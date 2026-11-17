import {
  AlignCenterHorizontal,
  AlignCenterVertical,
  AlignEndHorizontal,
  AlignEndVertical,
  AlignHorizontalSpaceAround,
  AlignStartHorizontal,
  AlignStartVertical,
  AlignVerticalSpaceAround,
  Bold,
  Copy,
  Spline,
  Trash2,
} from 'lucide-react';
import { memo, useEffect, useMemo, useRef, type CSSProperties, type RefObject } from 'react';
import { Select, type SelectItem } from '@/bestiaire/Select';
import { useT } from '@/i18n';
import type { Alignment } from './layout';
import { shapeLabel } from './labels';
import { CATEGORIES } from './library';
import type { DiagramEdge, DiagramHue, DiagramNode, EdgePath } from './model';
import { HUES } from './ops';
import { shortcutText } from '@/lib/shortcuts';

const FONT_SIZES = ['12', '14', '16', '20', '24', '32'];
const ALIGNMENTS: { how: Alignment; icon: typeof AlignStartVertical }[] = [
  { how: 'left', icon: AlignStartVertical },
  { how: 'center', icon: AlignCenterVertical },
  { how: 'right', icon: AlignEndVertical },
  { how: 'top', icon: AlignStartHorizontal },
  { how: 'middle', icon: AlignCenterHorizontal },
  { how: 'bottom', icon: AlignEndHorizontal },
];

/** Pastille d'une teinte du thème, pour les listes de couleurs. */
const Swatch = ({ hue }: { hue: DiagramHue | null }) => (
  <span
    className={`dg-swatch${hue ? '' : ' default'}`}
    style={{ '--dg-hue': hue ? `var(--hue-${hue})` : undefined } as CSSProperties}
    aria-hidden
  />
);

/** Valeur commune d'une sélection, ou `''` si elle diffère. */
function common<T, V>(items: T[], read: (item: T) => V): V | '' {
  const first = items.length ? read(items[0]) : '';
  return items.every((i) => read(i) === first) ? first : '';
}

export interface StylePanelProps {
  nodes: DiagramNode[];
  edges: DiagramEdge[];
  /** Champ du texte du connecteur : Entrée sur un connecteur sélectionné y met le focus. */
  labelRef: RefObject<HTMLInputElement | null>;
  onNodes: (patch: (node: DiagramNode) => Partial<DiagramNode>) => void;
  onEdges: (patch: Partial<DiagramEdge>) => void;
  onAlign: (how: Alignment) => void;
  onDistribute: (axis: 'horizontal' | 'vertical') => void;
  onDuplicate: () => void;
  onDelete: () => void;
  /** Formes vers lesquelles relier la forme sélectionnée (liaison au clavier). */
  targets: { id: string; label: string }[];
  onConnectTo: (id: string) => void;
  /** Identifiant de la liste « Relier à… », qui reçoit le focus avec la touche C. */
  connectId: string;
}

/**
 * Barre de style de la sélection, posée en haut du canevas : forme, couleur et texte des formes ;
 * texte, tracé, flèches et couleur des connecteurs ; alignement et répartition d'une sélection.
 */
export const StylePanel = memo(function StylePanel({
  nodes,
  edges,
  labelRef,
  onNodes,
  onEdges,
  onAlign,
  onDistribute,
  onDuplicate,
  onDelete,
  targets,
  onConnectTo,
  connectId,
}: StylePanelProps) {
  const t = useT();
  const hueOptions = (['', ...HUES] as const).map((hue) => ({
    value: hue,
    label: hue ? t(`diagram.colors.${hue}`) : t('diagram.colorDefault'),
    icon: <Swatch hue={hue || null} />,
  }));
  // Formes groupées par catégorie, chacune une fois (dans sa première catégorie).
  const shapeOptions = useMemo(() => {
    const seen = new Set<string>();
    const options: SelectItem<string>[] = [];
    for (const category of CATEGORIES) {
      const shapes = category.shapes.filter((s) => !seen.has(s) && seen.add(s));
      options.push(
        `#${t(`diagram.categories.${category.id}`)}`,
        ...shapes.map((shape) => ({ value: shape, label: shapeLabel(t, shape) })),
      );
    }
    // Forme inconnue (version plus récente) d'une forme sélectionnée : proposée telle quelle.
    for (const node of nodes)
      if (!seen.has(node.shape)) {
        seen.add(node.shape);
        options.push({ value: node.shape, label: node.shape });
      }
    return options;
  }, [nodes, t]);
  const edgeLabel = edges.length === 1 ? (edges[0].label ?? '') : '';
  const labelInput = useRef(edgeLabel);
  useEffect(() => {
    labelInput.current = edgeLabel;
  }, [edgeLabel]);

  return (
    <div className="dg-style" role="toolbar" aria-label={t('diagram.style')}>
      {nodes.length > 0 && (
        <>
          <Select<string>
            aria-label={t('diagram.shapesLabel')}
            value={common(nodes, (n) => n.shape)}
            placeholder={t('diagram.shapesLabel')}
            options={shapeOptions}
            onChange={(shape) => shape && onNodes(() => ({ shape }))}
          />
          <Select
            aria-label={t('diagram.color')}
            value={common(nodes, (n) => n.style?.hue ?? '')}
            placeholder={t('diagram.color')}
            options={hueOptions}
            onChange={(hue) =>
              onNodes((n) => ({ style: { ...n.style, hue: (hue || null) as DiagramHue | null } }))
            }
          />
          <Select
            aria-label={t('diagram.fontSize')}
            value={String(common(nodes, (n) => n.style?.fontSize ?? 14))}
            placeholder="—"
            options={FONT_SIZES.map((size) => ({ value: size, label: `${size} px` }))}
            onChange={(size) => onNodes((n) => ({ style: { ...n.style, fontSize: Number(size) } }))}
          />
          <button
            type="button"
            className={`icon-btn dg-tool${nodes.every((n) => n.style?.bold) ? ' on' : ''}`}
            aria-pressed={nodes.every((n) => n.style?.bold)}
            title={t('diagram.bold')}
            aria-label={t('diagram.bold')}
            onClick={() => {
              const bold = !nodes.every((n) => n.style?.bold);
              onNodes((n) => ({ style: { ...n.style, bold } }));
            }}
          >
            <Bold size={15} aria-hidden />
          </button>
          {nodes.length === 1 && targets.length > 0 && (
            <Select
              aria-label={t('diagram.connectTo')}
              value=""
              placeholder={t('diagram.connectTo')}
              options={targets.map((target) => ({ value: target.id, label: target.label }))}
              onChange={onConnectTo}
              id={connectId}
            />
          )}
        </>
      )}
      {nodes.length >= 2 && (
        <span className="dg-style-group" role="group" aria-label={t('diagram.align')}>
          {ALIGNMENTS.map(({ how, icon: Icon }) => (
            <button
              key={how}
              type="button"
              className="icon-btn dg-tool"
              title={t(`diagram.aligns.${how}`)}
              aria-label={t('common.labelled', {
                label: t('diagram.align'),
                value: t(`diagram.aligns.${how}`),
              })}
              onClick={() => onAlign(how)}
            >
              <Icon size={15} aria-hidden />
            </button>
          ))}
          {nodes.length >= 3 && (
            <>
              <button
                type="button"
                className="icon-btn dg-tool"
                title={t('diagram.distribute.horizontal')}
                aria-label={t('diagram.distribute.horizontal')}
                onClick={() => onDistribute('horizontal')}
              >
                <AlignHorizontalSpaceAround size={15} aria-hidden />
              </button>
              <button
                type="button"
                className="icon-btn dg-tool"
                title={t('diagram.distribute.vertical')}
                aria-label={t('diagram.distribute.vertical')}
                onClick={() => onDistribute('vertical')}
              >
                <AlignVerticalSpaceAround size={15} aria-hidden />
              </button>
            </>
          )}
        </span>
      )}
      {edges.length > 0 && (
        <>
          {edges.length === 1 && (
            <input
              ref={labelRef}
              key={edges[0].id}
              className="input dg-label-input"
              aria-label={t('diagram.edgeLabel')}
              placeholder={t('diagram.edgeLabel')}
              defaultValue={edgeLabel}
              onChange={(e) => (labelInput.current = e.target.value)}
              onBlur={() =>
                labelInput.current !== edgeLabel && onEdges({ label: labelInput.current })
              }
              onKeyDown={(e) => {
                e.stopPropagation();
                if (e.key === 'Enter' || e.key === 'Escape') e.currentTarget.blur();
              }}
            />
          )}
          <Select<EdgePath | ''>
            aria-label={t('diagram.path')}
            value={common(edges, (e) => e.path ?? 'step')}
            placeholder={t('diagram.path')}
            options={(['step', 'straight', 'curve'] as EdgePath[]).map((path) => ({
              value: path,
              label: t(`diagram.paths.${path}`),
              icon: <Spline size={14} aria-hidden />,
            }))}
            onChange={(path) => path && onEdges({ path })}
          />
          <Select<NonNullable<DiagramEdge['arrow']> | ''>
            aria-label={t('diagram.arrow')}
            value={common(edges, (e) => e.arrow ?? 'end')}
            placeholder={t('diagram.arrow')}
            options={(['end', 'both', 'none'] as const).map((arrow) => ({
              value: arrow,
              label: t(`diagram.arrows.${arrow}`),
            }))}
            onChange={(arrow) => arrow && onEdges({ arrow })}
          />
          <Select
            aria-label={t('diagram.color')}
            value={common(edges, (e) => e.hue ?? '')}
            placeholder={t('diagram.color')}
            options={hueOptions}
            onChange={(hue) => onEdges({ hue: (hue || null) as DiagramHue | null })}
          />
          <button
            type="button"
            className={`btn small ghost dg-tool${edges.every((e) => e.dashed) ? ' on' : ''}`}
            aria-pressed={edges.every((e) => e.dashed)}
            onClick={() => onEdges({ dashed: !edges.every((e) => e.dashed) })}
          >
            {t('diagram.dashed')}
          </button>
        </>
      )}
      <span className="spacer" />
      {nodes.length > 0 && (
        <button
          type="button"
          className="icon-btn dg-tool"
          title={t('common.withShortcut', {
            label: t('diagram.duplicate'),
            keys: shortcutText('duplicate', t),
          })}
          aria-label={t('diagram.duplicate')}
          onClick={onDuplicate}
        >
          <Copy size={15} aria-hidden />
        </button>
      )}
      <button
        type="button"
        className="icon-btn dg-tool"
        title={t('diagram.delete')}
        aria-label={t('diagram.delete')}
        onClick={onDelete}
      >
        <Trash2 size={15} aria-hidden />
      </button>
    </div>
  );
});
