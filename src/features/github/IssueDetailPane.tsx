import {
  CircleCheck,
  CircleSlash,
  Clock,
  ExternalLink,
  MessageSquare,
  Pencil,
  RotateCcw,
  Send,
  Tag,
  Users,
  WifiOff,
  X,
} from 'lucide-react';
import { useState } from 'react';
import { useAnchor } from '@/components/Popover';
import { describeError, useLocale, useT } from '@/i18n';
import { openExternal } from '@/lib/links';
import { matchesShortcut, shortcutText } from '@/lib/shortcuts';
import { relativeTime } from '@/lib/time';
import { isPendingComment, useGitHubIssues } from '@/store/githubIssues';
import { toast } from '@/store/toasts';
import { LabelChip, StateIcon } from './IssueBits';
import type { IssuePatch } from './issuesModel';
import { IssueInInkoi } from './IssueInInkoi';
import { NamePicker } from './NamePicker';

/** Date d'une issue (secondes Unix) en temps relatif. */
const ago = (seconds: number) => relativeTime(new Date(seconds * 1000).toISOString());

/**
 * Issue ouverte (rendue avec `key={numéro}` : une autre issue repart d'un état neuf, sans
 * brouillon ni mode édition hérités). Titre et description modifiables, fermeture (terminée ou non prévue) et
 * réouverture, étiquettes, personnes assignées, commentaires. Chaque modification passe par la
 * file hors ligne : sans réseau, elle s'affiche « en attente » et part au retour du réseau.
 */
export function IssueDetailPane({ pending }: { pending: boolean }) {
  const t = useT();
  const locale = useLocale();
  const detail = useGitHubIssues((s) => s.detail);
  const meta = useGitHubIssues((s) => s.meta);
  const offline = useGitHubIssues((s) => s.detailOffline);
  const loading = useGitHubIssues((s) => s.detailLoading);
  const error = useGitHubIssues((s) => s.detailError);
  const selected = useGitHubIssues((s) => s.selected);
  const repo = useGitHubIssues((s) => s.repo);
  const [editing, setEditing] = useState(false);
  const [title, setTitle] = useState('');
  const [body, setBody] = useState('');
  const [comment, setComment] = useState('');
  const [busy, setBusy] = useState(false);
  const labelsPicker = useAnchor();
  const peoplePicker = useAnchor();

  if (selected === null)
    return (
      <section className="gh-detail empty" aria-live="polite">
        <p className="faint">{t('github.issues.pick')}</p>
      </section>
    );
  if (!detail)
    return (
      <section className="gh-detail empty" aria-live="polite">
        {loading ? (
          <div className="loading-bar" />
        ) : (
          error != null && <p className="jira-test ko">{describeError(error)}</p>
        )}
      </section>
    );

  const { issue } = detail;
  const run = async (action: () => Promise<unknown>, queuedText: string) => {
    setBusy(true);
    try {
      const queued = await action();
      if (queued) toast(queuedText, 'info');
      return true;
    } catch (e) {
      toast(describeError(e), 'error');
      return false;
    } finally {
      setBusy(false);
    }
  };
  const update = (patch: IssuePatch) =>
    run(() => useGitHubIssues.getState().update(patch), t('github.issues.queued'));

  const save = async () => {
    const patch: IssuePatch = {};
    if (title.trim() && title.trim() !== issue.title) patch.title = title.trim();
    if (body !== detail.body) patch.body = body;
    if (!Object.keys(patch).length || (await update(patch))) setEditing(false);
  };

  const send = async () => {
    const text = comment.trim();
    if (!text) return;
    if (await run(() => useGitHubIssues.getState().comment(text), t('github.issues.queued')))
      setComment('');
  };

  return (
    <section className="gh-detail" aria-labelledby="gh-detail-title">
      {offline && (
        <p className="gh-offline" role="status">
          <WifiOff size={14} aria-hidden /> {t('github.issues.offlineDetail')}
        </p>
      )}
      <header className="gh-detail-head">
        <span className={`gh-state-badge ${issue.state}`}>
          <StateIcon issue={issue} size={14} />
          {issue.state === 'open'
            ? t('github.issues.state.open')
            : issue.stateReason === 'not-planned'
              ? t('github.issues.state.notPlanned')
              : t('github.issues.state.closed')}
        </span>
        <span className="faint">
          #{issue.number}
          {issue.author &&
            ` · ${t('github.issues.openedBy', { login: issue.author.login })}`} ·{' '}
          {ago(issue.createdAt)}
        </span>
        {pending && (
          <span className="gh-pending" role="status">
            <Clock size={13} aria-hidden /> {t('github.issues.pending')}
          </span>
        )}
        <span className="spacer" />
        <button
          type="button"
          className="icon-btn"
          title={t('github.issues.openOnGitHub')}
          aria-label={t('github.issues.openOnGitHub')}
          onClick={() => void openExternal(issue.url)}
        >
          <ExternalLink size={15} />
        </button>
      </header>

      {editing ? (
        <form
          className="gh-edit"
          onSubmit={(e) => {
            e.preventDefault();
            void save();
          }}
        >
          <input
            className="input gh-edit-title"
            autoFocus
            required
            aria-label={t('github.issues.title')}
            value={title}
            onChange={(e) => setTitle(e.target.value)}
          />
          <textarea
            className="input gh-edit-body"
            rows={10}
            aria-label={t('github.issues.body')}
            placeholder={t('github.issues.bodyPlaceholder')}
            value={body}
            onChange={(e) => setBody(e.target.value)}
          />
          <div className="row">
            <button className="btn primary small" type="submit" disabled={busy}>
              {t('connectors.save')}
            </button>
            <button className="btn ghost small" type="button" onClick={() => setEditing(false)}>
              <X size={13} /> {t('connectors.cancel')}
            </button>
          </div>
        </form>
      ) : (
        <>
          <div className="gh-title-row">
            <h2 id="gh-detail-title" className="gh-detail-title">
              {issue.title}
            </h2>
            <button
              type="button"
              className="icon-btn"
              title={t('github.issues.edit')}
              aria-label={t('github.issues.edit')}
              onClick={() => {
                setTitle(issue.title);
                setBody(detail.body);
                setEditing(true);
              }}
            >
              <Pencil size={15} />
            </button>
          </div>
          <div className="gh-body">
            {detail.body.trim() ? (
              detail.body
            ) : (
              <span className="faint">{t('github.issues.noBody')}</span>
            )}
          </div>
        </>
      )}

      <div className="gh-fields">
        <div className="gh-field">
          <span className="gh-field-name">
            <Tag size={13} aria-hidden /> {t('github.issues.labels')}
          </span>
          <span className="gh-field-value">
            {issue.labels.length ? (
              issue.labels.map((l) => <LabelChip key={l.name} label={l} />)
            ) : (
              <span className="faint">{t('github.issues.none')}</span>
            )}
          </span>
          <button type="button" className="btn ghost small" onClick={labelsPicker.toggle}>
            {t('github.issues.change')}
          </button>
        </div>
        <div className="gh-field">
          <span className="gh-field-name">
            <Users size={13} aria-hidden /> {t('github.issues.assignees')}
          </span>
          <span className="gh-field-value">
            {issue.assignees.length ? (
              issue.assignees.map((a) => `@${a.login}`).join(', ')
            ) : (
              <span className="faint">{t('github.issues.none')}</span>
            )}
          </span>
          <button type="button" className="btn ghost small" onClick={peoplePicker.toggle}>
            {t('github.issues.change')}
          </button>
        </div>
        {repo && <IssueInInkoi repo={repo} number={issue.number} />}
        {issue.milestone && (
          <div className="gh-field">
            <span className="gh-field-name">{t('github.issues.milestone')}</span>
            <span className="gh-field-value">{issue.milestone}</span>
          </div>
        )}
      </div>

      <div className="row gh-state-actions">
        {issue.state === 'open' ? (
          <>
            <button
              type="button"
              className="btn small"
              disabled={busy}
              onClick={() => void update({ state: 'closed', stateReason: 'completed' })}
            >
              <CircleCheck size={14} /> {t('github.issues.closeCompleted')}
            </button>
            <button
              type="button"
              className="btn ghost small"
              disabled={busy}
              onClick={() => void update({ state: 'closed', stateReason: 'not-planned' })}
            >
              <CircleSlash size={14} /> {t('github.issues.closeNotPlanned')}
            </button>
          </>
        ) : (
          <button
            type="button"
            className="btn small"
            disabled={busy}
            onClick={() => void update({ state: 'open', stateReason: 'reopened' })}
          >
            <RotateCcw size={14} /> {t('github.issues.reopen')}
          </button>
        )}
      </div>

      <h3 className="gh-comments-title">
        <MessageSquare size={14} aria-hidden />{' '}
        {t('github.issues.comments', { count: detail.comments.length })}
      </h3>
      <ol className="gh-comments">
        {detail.comments.map((c) => (
          <li key={c.id} className={isPendingComment(c) ? 'pending' : undefined}>
            <span className="gh-comment-head">
              <strong>{c.author ? `@${c.author.login}` : t('github.issues.ghost')}</strong>
              <span className="faint">
                {new Date(c.createdAt * 1000).toLocaleString(locale, {
                  dateStyle: 'medium',
                  timeStyle: 'short',
                })}
              </span>
              {isPendingComment(c) && (
                <span className="gh-pending">
                  <Clock size={12} aria-hidden /> {t('github.issues.pending')}
                </span>
              )}
            </span>
            <div className="gh-body">{c.body}</div>
          </li>
        ))}
      </ol>
      <form
        className="gh-comment-form"
        onSubmit={(e) => {
          e.preventDefault();
          void send();
        }}
      >
        <textarea
          className="input"
          rows={3}
          aria-label={t('github.issues.newComment', { keys: shortcutText('submit', t) })}
          placeholder={t('github.issues.newComment', { keys: shortcutText('submit', t) })}
          value={comment}
          onChange={(e) => setComment(e.target.value)}
          onKeyDown={(e) => {
            if (matchesShortcut(e, 'submit')) {
              e.preventDefault();
              void send();
            }
          }}
        />
        <button className="btn primary small" type="submit" disabled={busy || !comment.trim()}>
          <Send size={13} /> {t('github.issues.sendComment')}
        </button>
      </form>

      {labelsPicker.anchor && (
        <NamePicker
          anchor={labelsPicker.anchor}
          label={t('github.issues.labels')}
          options={(meta?.labels ?? issue.labels).map((l) => ({
            name: l.name,
            color: l.color,
            hint: l.description,
          }))}
          value={issue.labels.map((l) => l.name)}
          onClose={(labels) => {
            labelsPicker.close();
            if (labels) void update({ labels });
          }}
        />
      )}
      {peoplePicker.anchor && (
        <NamePicker
          anchor={peoplePicker.anchor}
          label={t('github.issues.assignees')}
          options={(meta?.assignees ?? issue.assignees).map((a) => ({ name: a.login }))}
          value={issue.assignees.map((a) => a.login)}
          onClose={(assignees) => {
            peoplePicker.close();
            if (assignees) void update({ assignees });
          }}
        />
      )}
    </section>
  );
}
