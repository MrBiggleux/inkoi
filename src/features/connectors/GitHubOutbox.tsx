import {
  AlertTriangle,
  Clock,
  MessageSquare,
  RefreshCw,
  Send,
  Trash2,
  XCircle,
} from 'lucide-react';
import { memo, useCallback } from 'react';
import { askConfirm } from '@/bestiaire/confirm';
import { describeError, useLocale, useT } from '@/i18n';
import { changedFields, githubWrite, useGitHub } from '@/lib/github';
import type { OutboxChoice, OutboxItem } from '@/lib/types';
import { toast } from '@/store/toasts';

type Input = Record<string, unknown>;

/** Texte court d'une valeur de champ (liste d'étiquettes, état, texte). */
function shortValue(value: unknown): string {
  if (Array.isArray(value)) return value.join(', ') || '—';
  const text = String(value ?? '').trim();
  return text.length > 80 ? `${text.slice(0, 79)}…` : text || '—';
}

/**
 * Une modification faite hors ligne : ce qu'elle change, son état, et les choix proposés quand
 * elle est en conflit (le serveur a changé les mêmes champs) ou en échec.
 *
 * Astuce React : la ligne est en `memo` et reçoit `onResolve` stable (`useCallback`) : quand une
 * autre ligne change, celle-ci ne se redessine pas.
 */
const OutboxRow = memo(function OutboxRow({
  item,
  onResolve,
  onComment,
}: {
  item: OutboxItem;
  onResolve: (item: OutboxItem, choice: OutboxChoice) => Promise<void>;
  onComment: (item: OutboxItem) => Promise<void>;
}) {
  const t = useT();
  const locale = useLocale();
  const input = (item.input ?? {}) as Input;
  const target = input.number
    ? `${String(input.repo)}#${String(input.number)}`
    : String(input.repo ?? '');
  const fields = changedFields(item);
  const server = (item.server ?? {}) as Input;
  const when = new Date(item.createdAt).toLocaleString(locale, {
    dateStyle: 'short',
    timeStyle: 'short',
  });
  const actionKey = (
    [
      'create_issue',
      'update_issue',
      'comment_issue',
      'move_project_item',
      'add_to_project',
    ].includes(item.action)
      ? item.action
      : 'other'
  ) as
    | 'create_issue'
    | 'update_issue'
    | 'comment_issue'
    | 'move_project_item'
    | 'add_to_project'
    | 'other';
  const textConflict = 'title' in server || 'body' in server;
  return (
    <li className={`github-outbox-item ${item.status}`}>
      <span className="github-outbox-icon" aria-hidden>
        {item.status === 'pending' ? (
          <Clock size={15} />
        ) : item.status === 'conflict' ? (
          <AlertTriangle size={15} />
        ) : (
          <XCircle size={15} />
        )}
      </span>
      <div className="grow">
        <strong>
          {t(`github.outbox.actions.${actionKey}`)} <span className="faint">{target}</span>
        </strong>
        <small>
          {t(`github.outbox.status.${item.status}`)} · {when}
          {fields.length > 0 &&
            ` · ${fields.map((f) => t(`github.outbox.fields.${f as 'title'}`)).join(', ')}`}
        </small>
        {item.status === 'conflict' && (
          <ul className="github-outbox-diff">
            {Object.keys(server).map((field) => (
              <li key={field}>
                <span>{t(`github.outbox.fields.${field as 'title'}`)}</span>
                <span>
                  {t('github.outbox.onGitHub')} <q>{shortValue(server[field])}</q>
                </span>
                <span>
                  {t('github.outbox.yours')} <q>{shortValue(input[field])}</q>
                </span>
              </li>
            ))}
          </ul>
        )}
        {item.status === 'failed' && item.error != null && (
          <span className="jira-test ko">{describeError(item.error)}</span>
        )}
        {item.status !== 'pending' && (
          <div className="row github-outbox-actions">
            {item.status === 'conflict' ? (
              <button className="btn small" onClick={() => void onResolve(item, 'force')}>
                <Send size={13} /> {t('github.outbox.force')}
              </button>
            ) : (
              <button className="btn small" onClick={() => void onResolve(item, 'retry')}>
                <RefreshCw size={13} /> {t('github.outbox.retry')}
              </button>
            )}
            {item.status === 'conflict' && textConflict && (
              <button className="btn small" onClick={() => void onComment(item)}>
                <MessageSquare size={13} /> {t('github.outbox.comment')}
              </button>
            )}
            <button className="btn ghost small" onClick={() => void onResolve(item, 'discard')}>
              <Trash2 size={13} /> {t('github.outbox.discard')}
            </button>
          </div>
        )}
      </div>
    </li>
  );
});

/**
 * Modifications GitHub faites hors ligne (C3.2) : envoyées d'elles-mêmes au retour du réseau ;
 * celles en conflit ou en échec attendent le choix de l'utilisateur. Rien ne s'efface sans lui.
 */
export function GitHubOutbox() {
  const t = useT();
  const outbox = useGitHub((s) => s.outbox);
  const flushing = useGitHub((s) => s.flushing);
  const pending = outbox.filter((i) => i.status === 'pending').length;

  const send = async () => {
    try {
      const report = await useGitHub.getState().flush();
      if (!report) return;
      if (report.offline) toast(t('github.outbox.stillOffline'), 'info');
      else
        toast(
          t('github.outbox.report', {
            sent: report.sent,
            conflicts: report.conflicts,
            failed: report.failed,
          }),
          report.conflicts || report.failed ? 'info' : 'success',
        );
    } catch (e) {
      toast(describeError(e), 'error');
    }
  };

  const onResolve = useCallback(
    async (item: OutboxItem, choice: OutboxChoice) => {
      if (
        choice === 'discard' &&
        !(await askConfirm({
          title: t('github.outbox.discardTitle'),
          message: t('github.outbox.discardMessage'),
          confirmLabel: t('github.outbox.discard'),
          danger: true,
        }))
      )
        return;
      try {
        await useGitHub.getState().resolve(item.id, choice);
      } catch (e) {
        toast(describeError(e), 'error');
      }
    },
    [t],
  );

  // La version locale du titre ou de la description part en commentaire ; la modification est
  // ensuite retirée de la file (le serveur garde ses valeurs).
  const onComment = useCallback(
    async (item: OutboxItem) => {
      const input = (item.input ?? {}) as Input;
      const parts = [t('github.outbox.commentIntro')];
      if (typeof input.title === 'string')
        parts.push(
          t('github.outbox.commentField', {
            field: t('github.outbox.fields.title'),
            value: input.title,
          }),
        );
      if (typeof input.body === 'string')
        parts.push(
          t('github.outbox.commentField', {
            field: t('github.outbox.fields.body'),
            value: `\n\n${input.body
              .split('\n')
              .map((line) => `> ${line}`)
              .join('\n')}`,
          }),
        );
      try {
        await githubWrite('comment_issue', {
          accountId: item.account,
          repo: input.repo,
          number: input.number,
          body: parts.join('\n\n'),
        });
        await useGitHub.getState().resolve(item.id, 'discard');
        toast(t('github.outbox.commented'), 'success');
      } catch (e) {
        toast(describeError(e), 'error');
      }
    },
    [t],
  );

  if (!outbox.length) return null;
  return (
    <section className="github-outbox" aria-labelledby="github-outbox-title">
      <div className="row">
        <h4 id="github-outbox-title" className="grow">
          {t('github.outbox.title')} <span className="connector-count">{outbox.length}</span>
        </h4>
        <button className="btn small" disabled={!pending || flushing} onClick={() => void send()}>
          <Send size={13} /> {flushing ? t('github.outbox.sending') : t('github.outbox.send')}
        </button>
      </div>
      <p className="hint">{t('github.outbox.hint')}</p>
      <ul className="github-outbox-list">
        {outbox.map((item) => (
          <OutboxRow key={item.id} item={item} onResolve={onResolve} onComment={onComment} />
        ))}
      </ul>
    </section>
  );
}
