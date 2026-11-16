import { Handle, NodeResizer, Position, type Node, type NodeProps } from '@xyflow/react';
import { memo, useContext, useEffect, useRef, type CSSProperties } from 'react';
import { useT } from '@/i18n';
import { compartments, shapeDef } from './library';
import type { DiagramNode } from './model';
import { GRID } from './ops';
import { ShapeActionsContext } from './shapeActions';
import { shapeGeometry } from './shapes';

/** Données passées par l'éditeur à chaque nœud React Flow. */
export interface ShapeData extends Record<string, unknown> {
  node: DiagramNode;
  editing: boolean;
  readOnly: boolean;
}

export type ShapeFlowNode = Node<ShapeData, 'shape'>;

const SIDES = [
  ['top', Position.Top],
  ['right', Position.Right],
  ['bottom', Position.Bottom],
  ['left', Position.Left],
] as const;

/** Texte affiché d'une forme, selon sa disposition (compartiments : sections séparées par `--`). */
function ShapeText({ text, layout }: { text: string; layout: string }) {
  if (layout !== 'compartments') return <div className="dg-text">{text}</div>;
  const [title, ...sections] = compartments(text);
  return (
    <div className="dg-compartments">
      <div className="dg-compartment title">{title}</div>
      {sections.map((section, i) => (
        <div key={i} className="dg-compartment">
          {section}
        </div>
      ))}
    </div>
  );
}

/**
 * Une forme du diagramme : contour SVG à la taille réelle du nœud, texte placé selon la
 * disposition de la forme (`library.ts`), quatre points d'accroche (un connecteur part de
 * n'importe lequel et arrive sur n'importe lequel).
 *
 * Astuce React : `memo` + des `data` stables par nœud ; déplacer une forme ne redessine
 * qu'elle, pas les 500 autres.
 */
export const ShapeNode = memo(function ShapeNode({
  data,
  width,
  height,
  selected,
}: NodeProps<ShapeFlowNode>) {
  const t = useT();
  const actions = useContext(ShapeActionsContext);
  const { node, editing, readOnly } = data;
  const area = useRef<HTMLTextAreaElement>(null);
  const w = width ?? node.width;
  const h = height ?? node.height;
  const def = shapeDef(node.shape);
  const geometry = shapeGeometry(node.shape, w, h);
  const Icon = def.layout === 'icon' ? def.icon : undefined;
  const pad = geometry.pad ?? {
    top: geometry.inset.y,
    right: geometry.inset.x,
    bottom: geometry.inset.y,
    left: geometry.inset.x,
  };

  useEffect(() => {
    if (editing) area.current?.select();
  }, [editing]);

  const box = geometry.textBox;
  const style = {
    '--dg-hue': node.style?.hue ? `var(--hue-${node.style.hue})` : undefined,
    '--dg-font-size': node.style?.fontSize ? `${node.style.fontSize}px` : undefined,
    padding: `${pad.top}px ${pad.right}px ${pad.bottom}px ${pad.left}px`,
  } as CSSProperties;
  // Zone du texte : un bandeau (`textBox`), sous la forme (`below`, `icon`), ou la forme entière.
  const slot = box
    ? ({ left: box.x, top: box.y, width: box.width, height: box.height } as CSSProperties)
    : undefined;

  const classes = [
    'dg-node',
    `shape-${node.shape}`,
    `layout-${def.layout}`,
    node.style?.hue && 'tinted',
    node.style?.bold && 'bold',
    def.underline && 'underline',
    selected && 'selected',
  ]
    .filter(Boolean)
    .join(' ');
  const outlineClass = [
    'dg-outline',
    geometry.ghost && 'ghost',
    geometry.dashed && 'dashed',
    geometry.thick && 'thick',
  ]
    .filter(Boolean)
    .join(' ');

  const text = editing ? (
    <textarea
      ref={area}
      className="dg-text dg-editor nodrag nowheel"
      aria-label={t('diagram.editText')}
      defaultValue={node.text}
      onBlur={(e) => {
        actions.onText(node.id, e.currentTarget.value);
        actions.onEditEnd();
      }}
      onKeyDown={(e) => {
        // Échap ou Ctrl+Entrée terminent la saisie ; Entrée seule va à la ligne.
        if (e.key === 'Escape' || (e.key === 'Enter' && (e.ctrlKey || e.metaKey))) {
          e.preventDefault();
          e.currentTarget.blur();
        }
        e.stopPropagation();
      }}
    />
  ) : (
    <ShapeText text={node.text} layout={def.layout} />
  );

  return (
    <div className={classes} style={style}>
      {!readOnly && (
        // Poignées de taille, seulement sur la forme sélectionnée ; taille calée sur la grille par l'éditeur.
        <NodeResizer
          isVisible={selected && !editing}
          minWidth={def.layout === 'below' ? 8 : GRID * 2}
          minHeight={def.layout === 'below' ? 8 : GRID * 2}
          lineClassName="dg-resize-line"
          handleClassName="dg-resize-handle"
        />
      )}
      <svg className="dg-shape" width={w} height={h} aria-hidden>
        <path className={outlineClass} d={geometry.outline} />
        {geometry.solid && <path className="dg-solid" d={geometry.solid} />}
        {geometry.detail && <path className="dg-detail" d={geometry.detail} />}
      </svg>
      {Icon && (
        <Icon
          className="dg-pictogram"
          size={Math.max(16, Math.min(w, h) * 0.86)}
          strokeWidth={1.5}
          aria-hidden
        />
      )}
      {def.layout === 'below' || def.layout === 'icon' ? (
        <div className="dg-below">{text}</div>
      ) : slot ? (
        <div className={`dg-slot${def.layout === 'band' ? ' vertical' : ''}`} style={slot}>
          {text}
        </div>
      ) : (
        text
      )}
      {!readOnly &&
        SIDES.map(([id, position]) => (
          <Handle key={id} id={id} type="source" position={position} className="dg-handle" />
        ))}
    </div>
  );
});
