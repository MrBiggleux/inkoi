import { Handle, NodeResizer, Position, type Node, type NodeProps } from '@xyflow/react';
import { memo, useEffect, useRef, type CSSProperties } from 'react';
import { useT } from '@/i18n';
import type { DiagramNode } from './model';
import { GRID } from './ops';
import { shapeGeometry } from './shapes';

/** Données passées par l'éditeur à chaque nœud React Flow. */
export interface ShapeData extends Record<string, unknown> {
  node: DiagramNode;
  editing: boolean;
  readOnly: boolean;
  onText: (id: string, text: string) => void;
  onEditEnd: () => void;
}

export type ShapeFlowNode = Node<ShapeData, 'shape'>;

const SIDES = [
  ['top', Position.Top],
  ['right', Position.Right],
  ['bottom', Position.Bottom],
  ['left', Position.Left],
] as const;

/**
 * Une forme du diagramme : contour SVG à la taille réelle du nœud, texte centré, quatre points
 * d'accroche (un connecteur part de n'importe lequel et arrive sur n'importe lequel).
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
  const { node, editing, readOnly } = data;
  const area = useRef<HTMLTextAreaElement>(null);
  const w = width ?? node.width;
  const h = height ?? node.height;
  const geometry = shapeGeometry(node.shape, w, h);

  useEffect(() => {
    if (editing) area.current?.select();
  }, [editing]);

  const style = {
    '--dg-hue': node.style?.hue ? `var(--hue-${node.style.hue})` : undefined,
    '--dg-font-size': node.style?.fontSize ? `${node.style.fontSize}px` : undefined,
    padding: `${geometry.inset.y}px ${geometry.inset.x}px`,
  } as CSSProperties;

  return (
    <div
      className={`dg-node shape-${node.shape}${node.style?.hue ? ' tinted' : ''}${node.style?.bold ? ' bold' : ''}${selected ? ' selected' : ''}`}
      style={style}
    >
      {!readOnly && (
        // Poignées de taille, seulement sur la forme sélectionnée ; taille calée sur la grille par l'éditeur.
        <NodeResizer
          isVisible={selected && !editing}
          minWidth={GRID * 2}
          minHeight={GRID * 2}
          lineClassName="dg-resize-line"
          handleClassName="dg-resize-handle"
        />
      )}
      <svg className="dg-shape" width={w} height={h} aria-hidden>
        <path className="dg-outline" d={geometry.outline} />
        {geometry.detail && <path className="dg-detail" d={geometry.detail} />}
      </svg>
      {editing ? (
        <textarea
          ref={area}
          className="dg-text dg-editor nodrag nowheel"
          aria-label={t('diagram.editText')}
          defaultValue={node.text}
          onBlur={(e) => {
            data.onText(node.id, e.currentTarget.value);
            data.onEditEnd();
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
        <div className="dg-text">{node.text}</div>
      )}
      {!readOnly &&
        SIDES.map(([id, position]) => (
          <Handle key={id} id={id} type="source" position={position} className="dg-handle" />
        ))}
    </div>
  );
});
