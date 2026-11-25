import { CircleCheck, CircleDot, CircleSlash } from 'lucide-react';
import type { CSSProperties } from 'react';
import type { Issue, IssueLabel } from '@bestiaire/connectors';
import './github.css';

/**
 * Pièces communes à la vue Issues (chargée à la demande) et au bloc d'issue de l'éditeur :
 * gardées à part pour que l'éditeur n'embarque pas la vue entière.
 */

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
export function StateIcon({
  issue,
  size = 16,
}: {
  issue: Pick<Issue, 'state' | 'stateReason'>;
  size?: number;
}) {
  if (issue.state === 'open')
    return <CircleDot size={size} className="gh-state open" aria-hidden />;
  if (issue.stateReason === 'not-planned')
    return <CircleSlash size={size} className="gh-state not-planned" aria-hidden />;
  return <CircleCheck size={size} className="gh-state closed" aria-hidden />;
}
