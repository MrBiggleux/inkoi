import { useVirtualizer } from '@tanstack/react-virtual';
import { CircleCheck, CircleDot, CircleSlash, Clock, MessageSquare } from 'lucide-react';
import { memo, useCallback, useEffect, useRef, type CSSProperties } from 'react';
import type { Issue, IssueLabel } from '@bestiaire/connectors';
import { useT } from '@/i18n';
import { relativeTime } from '@/lib/time';

/** Hauteur d'une ligne (deux lignes de texte). */
const ROW = 58;

/** Pastille d'une étiquette : la couleur de GitHub sur un point, le texte aux couleurs du thème. */
export function LabelChip({ label }: { label: IssueLabel }) {
  return (
    <span className="gh-label" title={label.description ?? undefined}>
      <span
        className="gh-label-dot"
        style={{ '--label-color': `#${label.color}` } as CSSProperties}
        aria-hidden
      />
      {label.name}
    </span>
  );
}

/** Icône de l'état : ouverte, terminée, non prévue. */
export function StateIcon({ issue, size = 16 }: { issue: Issue; size?: number }) {
  if (issue.state === 'open')
    return <CircleDot size={size} className="gh-state open" aria-hidden />;
  if (issue.stateReason === 'not-planned')
    return <CircleSlash size={size} className="gh-state not-planned" aria-hidden />;
  return <CircleCheck size={size} className="gh-state closed" aria-hidden />;
}

/**
 * Une issue de la liste. Astuce React : en `memo`, avec des props stables (`onSelect` créé une
 * fois par `useCallback`), seule la ligne dont l'issue ou la sélection change se redessine,
 * même avec 1 000 lignes.
 */
const IssueRow = memo(function IssueRow({
  issue,
  selected,
  pending,
  onSelect,
  style,
}: {
  issue: Issue;
  selected: boolean;
  pending: boolean;
  onSelect: (number: number) => void;
  style: CSSProperties;
}) {
  const t = useT();
  return (
    <div
      id={`gh-issue-${issue.number}`}
      role="option"
      aria-selected={selected}
      className={`gh-row${selected ? ' selected' : ''}`}
      style={style}
      onClick={() => onSelect(issue.number)}
    >
      <StateIcon issue={issue} />
      <div className="gh-row-main">
        <span className="gh-row-title">{issue.title}</span>
        <span className="gh-row-meta">
          #{issue.number} · {relativeTime(new Date(issue.updatedAt * 1000).toISOString())}
          {issue.labels.slice(0, 3).map((l) => (
            <LabelChip key={l.name} label={l} />
          ))}
          {issue.labels.length > 3 && <span className="faint">+{issue.labels.length - 3}</span>}
        </span>
      </div>
      {pending && (
        <span className="gh-pending" title={t('github.issues.pending')}>
          <Clock size={13} aria-label={t('github.issues.pending')} />
        </span>
      )}
      {issue.assignees.length > 0 && (
        <span className="gh-row-people faint">
          {issue.assignees.map((a) => `@${a.login}`).join(', ')}
        </span>
      )}
      {issue.comments > 0 && (
        <span
          className="gh-row-comments faint"
          aria-label={t('github.issues.comments', { count: issue.comments })}
        >
          <MessageSquare size={13} aria-hidden /> {issue.comments}
        </span>
      )}
    </div>
  );
});

/**
 * Liste des issues, virtualisée (@tanstack/react-virtual) : seules les lignes visibles sont dans
 * le DOM, 1 000 issues défilent sans à-coups. Au clavier : ↑ / ↓, Début / Fin choisissent
 * l'issue ouverte.
 */
export function IssueList({
  issues,
  selected,
  pending,
  onSelect,
  label,
}: {
  issues: readonly Issue[];
  selected: number | null;
  pending: ReadonlySet<number>;
  onSelect: (number: number) => void;
  label: string;
}) {
  const scroller = useRef<HTMLDivElement>(null);
  const virtualizer = useVirtualizer({
    count: issues.length,
    getScrollElement: () => scroller.current,
    estimateSize: () => ROW,
    overscan: 12,
  });
  const index = issues.findIndex((i) => i.number === selected);
  const select = useCallback((number: number) => onSelect(number), [onSelect]);

  // L'issue choisie au clavier reste visible.
  useEffect(() => {
    if (index >= 0) virtualizer.scrollToIndex(index, { align: 'auto' });
  }, [index, virtualizer]);

  return (
    <div
      ref={scroller}
      className="gh-list"
      role="listbox"
      tabIndex={0}
      aria-label={label}
      aria-activedescendant={selected !== null ? `gh-issue-${selected}` : undefined}
      onKeyDown={(e) => {
        const last = issues.length - 1;
        const to =
          e.key === 'ArrowDown'
            ? Math.min(last, index + 1)
            : e.key === 'ArrowUp'
              ? Math.max(0, index - 1)
              : e.key === 'Home'
                ? 0
                : e.key === 'End'
                  ? last
                  : null;
        if (to === null || last < 0) return;
        e.preventDefault();
        onSelect(issues[to].number);
      }}
    >
      <div className="gh-list-inner" style={{ height: virtualizer.getTotalSize() }}>
        {virtualizer.getVirtualItems().map((row) => {
          const issue = issues[row.index];
          return (
            <IssueRow
              key={issue.number}
              issue={issue}
              selected={issue.number === selected}
              pending={pending.has(issue.number)}
              onSelect={select}
              style={{ transform: `translateY(${row.start}px)`, height: ROW }}
            />
          );
        })}
      </div>
    </div>
  );
}
