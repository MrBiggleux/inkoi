import {
  Bold,
  ChevronsDownUp,
  ChevronsUpDown,
  CornerDownRight,
  ListPlus,
  Outdent,
  Trash2,
} from 'lucide-react';
import { memo, type CSSProperties } from 'react';
import { Select } from '@/bestiaire/Select';
import { useT } from '@/i18n';
import type { DiagramHue, DiagramNode } from './model';
import { HUES } from './ops';

export interface MindmapBarProps {
  /** Nœud sélectionné. */
  node: DiagramNode;
  isRoot: boolean;
  hasChildren: boolean;
  onChild: () => void;
  onSibling: () => void;
  onOutdent: () => void;
  onFold: () => void;
  onHue: (hue: DiagramHue | null) => void;
  onBold: () => void;
  onDelete: () => void;
}

/**
 * Barre d'une carte mentale : les gestes du clavier en boutons (souris, doigt, stylet), couleur
 * de la branche et gras. Les raccourcis sont rappelés dans les infobulles.
 */
export const MindmapBar = memo(function MindmapBar({
  node,
  isRoot,
  hasChildren,
  onChild,
  onSibling,
  onOutdent,
  onFold,
  onHue,
  onBold,
  onDelete,
}: MindmapBarProps) {
  const t = useT();
  const tool = (
    label: string,
    keys: string,
    Icon: typeof Bold,
    onClick: () => void,
    disabled = false,
  ) => (
    <button
      type="button"
      className="icon-btn dg-tool"
      title={t('common.withShortcut', { label, keys })}
      aria-label={label}
      aria-keyshortcuts={keys}
      disabled={disabled}
      onClick={onClick}
    >
      <Icon size={15} aria-hidden />
    </button>
  );
  const folded = !!node.collapsed;
  return (
    <div className="dg-style" role="toolbar" aria-label={t('diagram.mindmap.toolbar')}>
      {tool(t('diagram.mindmap.addChild'), 'Tab', CornerDownRight, onChild)}
      {tool(t('diagram.mindmap.addSibling'), 'Enter', ListPlus, onSibling)}
      {tool(t('diagram.mindmap.outdent'), 'Shift+Tab', Outdent, onOutdent, isRoot)}
      {tool(
        t(folded ? 'diagram.mindmap.unfold' : 'diagram.mindmap.fold'),
        'Space',
        folded ? ChevronsUpDown : ChevronsDownUp,
        onFold,
        !hasChildren,
      )}
      <Select
        aria-label={t('diagram.mindmap.branchColor')}
        value={node.style?.hue ?? ''}
        placeholder={t('diagram.mindmap.branchColor')}
        options={(['', ...HUES] as const).map((hue) => ({
          value: hue,
          label: hue ? t(`diagram.colors.${hue}`) : t('diagram.colorDefault'),
          icon: (
            <span
              className={`dg-swatch${hue ? '' : ' default'}`}
              style={{ '--dg-hue': hue ? `var(--hue-${hue})` : undefined } as CSSProperties}
              aria-hidden
            />
          ),
        }))}
        onChange={(hue) => onHue((hue || null) as DiagramHue | null)}
      />
      <button
        type="button"
        className={`icon-btn dg-tool${node.style?.bold ? ' on' : ''}`}
        aria-pressed={!!node.style?.bold}
        title={t('diagram.bold')}
        aria-label={t('diagram.bold')}
        onClick={onBold}
      >
        <Bold size={15} aria-hidden />
      </button>
      <span className="spacer" />
      {tool(t('diagram.mindmap.delete'), 'Delete', Trash2, onDelete)}
    </div>
  );
});
