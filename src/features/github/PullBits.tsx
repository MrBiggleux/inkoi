import {
  CircleAlert,
  CircleCheck,
  CircleDashed,
  CircleX,
  GitMerge,
  GitPullRequest,
  GitPullRequestDraft,
  MessageSquare,
} from 'lucide-react';
import { memo } from 'react';
import type { RepoPullRequest } from '@bestiaire/connectors';
import { useT } from '@/i18n';
import { openExternal } from '@/lib/links';
import { relativeTime } from '@/lib/time';
import { LabelChip } from './IssueBits';
import './github.css';

/** Icône d'une PR : brouillon, ouverte, fusionnée. */
export function PullIcon({ pr, size = 16 }: { pr: RepoPullRequest; size?: number }) {
  if (pr.state === 'merged') return <GitMerge size={size} className="gh-pr merged" aria-hidden />;
  if (pr.draft) return <GitPullRequestDraft size={size} className="gh-pr draft" aria-hidden />;
  return <GitPullRequest size={size} className="gh-pr open" aria-hidden />;
}

/**
 * Pastilles d'une PR : vérifications, relecture, conflits, brouillon. Les problèmes (échec,
 * changements demandés, conflit) ressortent ; le reste reste discret.
 */
export function PullBadges({ pr }: { pr: RepoPullRequest }) {
  const t = useT();
  const checks =
    pr.checks === 'success'
      ? { icon: CircleCheck, tone: 'ok', label: t('github.pulls.checks.success') }
      : pr.checks === 'failure'
        ? { icon: CircleX, tone: 'ko', label: t('github.pulls.checks.failure') }
        : pr.checks === 'pending'
          ? { icon: CircleDashed, tone: 'wait', label: t('github.pulls.checks.pending') }
          : null;
  const review =
    pr.review === 'approved'
      ? { tone: 'ok', label: t('github.pulls.review.approved') }
      : pr.review === 'changes-requested'
        ? { tone: 'ko', label: t('github.pulls.review.changes') }
        : pr.review === 'review-required'
          ? { tone: 'wait', label: t('github.pulls.review.required') }
          : null;
  return (
    <span className="gh-pull-badges">
      {pr.draft && <span className="gh-pull-badge">{t('github.pulls.draft')}</span>}
      {checks && (
        <span className={`gh-pull-badge ${checks.tone}`} title={checks.label}>
          <checks.icon size={12} aria-hidden /> {checks.label}
        </span>
      )}
      {review && <span className={`gh-pull-badge ${review.tone}`}>{review.label}</span>}
      {pr.conflicts === true && (
        <span className="gh-pull-badge ko">
          <CircleAlert size={12} aria-hidden /> {t('github.pulls.conflicts')}
        </span>
      )}
    </span>
  );
}

/**
 * Une PR : titre, dépôt et numéro, auteur, étiquettes, pastilles, commentaires, mise à jour. Un
 * clic l'ouvre sur GitHub. Astuce React : en `memo`, la ligne ne se redessine que si sa PR change.
 */
export const PullRow = memo(function PullRow({
  pr,
  compact = false,
}: {
  pr: RepoPullRequest;
  /** Bloc de l'éditeur : sans étiquettes ni auteur. */
  compact?: boolean;
}) {
  const t = useT();
  return (
    <li className={`gh-pull${compact ? ' compact' : ''}`}>
      <PullIcon pr={pr} />
      <button
        type="button"
        className="gh-pull-main"
        title={t('github.issues.openOnGitHub')}
        onClick={() => void openExternal(pr.url)}
      >
        <span className="gh-pull-title">{pr.title}</span>
        <span className="gh-pull-meta faint">
          {pr.repo}#{pr.number}
          {!compact && ` · @${pr.author}`} ·{' '}
          {relativeTime(new Date(pr.updatedAt * 1000).toISOString())}
        </span>
      </button>
      {!compact && (pr.labels ?? []).slice(0, 2).map((l) => <LabelChip key={l.name} label={l} />)}
      <PullBadges pr={pr} />
      {!compact && pr.comments > 0 && (
        <span
          className="gh-pull-comments faint"
          aria-label={t('github.issues.comments', { count: pr.comments })}
        >
          <MessageSquare size={12} aria-hidden /> {pr.comments}
        </span>
      )}
    </li>
  );
});
