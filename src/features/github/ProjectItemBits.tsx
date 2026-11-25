import {
  CircleDashed,
  GitMerge,
  GitPullRequest,
  GitPullRequestClosed,
  GitPullRequestDraft,
  Lock,
} from 'lucide-react';
import type { ProjectItem } from '@bestiaire/connectors';
import { StateIcon } from './IssueBits';
import type { ProjectColumn } from './projectsModel';
import { hueOf } from './projectsModel';

/** Icône d'un élément : issue (état), pull request (ouverte, brouillon, fusionnée, fermée), brouillon. */
export function ItemIcon({ item }: { item: ProjectItem }) {
  if (item.kind === 'issue')
    return (
      <StateIcon
        issue={{
          state: item.state === 'closed' ? 'closed' : 'open',
          stateReason: null,
        }}
        size={15}
      />
    );
  if (item.kind === 'pull-request') {
    const Icon =
      item.state === 'merged'
        ? GitMerge
        : item.state === 'closed'
          ? GitPullRequestClosed
          : item.state === 'draft'
            ? GitPullRequestDraft
            : GitPullRequest;
    return <Icon size={15} className={`gh-pr ${item.state ?? 'open'}`} aria-hidden />;
  }
  if (item.kind === 'draft-issue')
    return <CircleDashed size={15} className="gh-state not-planned" aria-hidden />;
  return <Lock size={15} className="gh-state not-planned" aria-hidden />;
}

/** Pastille de couleur d'une colonne, aux teintes du thème. */
export function ColumnDot({ column }: { column: Pick<ProjectColumn, 'color' | 'id'> }) {
  return (
    <span
      className={`gh-column-dot${column.id === null ? ' none' : ''}`}
      data-hue={hueOf(column.color)}
      aria-hidden
    />
  );
}
