import { Check, Eye, Loader, PencilLine, ShieldAlert, Trash2, X } from 'lucide-react';
import { memo, useEffect, useRef, useState } from 'react';
import { askConfirm } from '@/bestiaire/confirm';
import { useLocale, useT } from '@/i18n';
import type { ToolActivity, ToolLogEntry } from '@/lib/ai/tools';
import { backend } from '@/lib/backend';
import type { PendingWrite } from '@/store/chat';

/** Paramètres lisibles d'un appel (JSON indenté, raccourci). */
export function prettyInput(input: unknown, max = 1200): string {
  const text = JSON.stringify(input ?? {}, null, 2) ?? '';
  return text.length > max ? `${text.slice(0, max)}\n…` : text;
}

/**
 * Appels d'outils d'une réponse : lecture (œil) ou écriture (crayon), connecteur, action, état.
 * Astuce React : `memo` : la liste d'une réponse finie ne se redessine plus pendant les suivantes.
 */
export const ToolActivityList = memo(function ToolActivityList({
  activity,
}: {
  activity: readonly ToolActivity[];
}) {
  const t = useT();
  if (!activity.length) return null;
  return (
    <ul className="chat-tool-list" aria-label={t('ai.tools.calls')}>
      {activity.map((a) => (
        <li key={a.id} className={`chat-tool ${a.status}`}>
          {a.write ? <PencilLine size={13} aria-hidden /> : <Eye size={13} aria-hidden />}
          <span className="chat-tool-name">
            {a.connectorName} · {a.title}
          </span>
          <span className="chat-tool-status">
            {a.status === 'running' && <Loader size={12} className="spin" aria-hidden />}
            {a.status === 'done' && <Check size={12} aria-hidden />}
            {(a.status === 'refused' || a.status === 'failed') && <X size={12} aria-hidden />}
            {t(`ai.tools.status.${a.status}`)}
          </span>
          {a.error && <span className="chat-tool-error">{a.error}</span>}
        </li>
      ))}
    </ul>
  );
});

/**
 * Carte d'accord pour une écriture : rien ne part sans « Autoriser ». Échap ou « Refuser » la
 * refusent ; le focus arrive sur la carte pour qu'on puisse répondre au clavier.
 */
export function ConfirmWrite({ pending }: { pending: PendingWrite }) {
  const t = useT();
  const card = useRef<HTMLDivElement>(null);
  useEffect(() => {
    card.current?.focus();
  }, [pending]);
  return (
    <div
      ref={card}
      className="chat-confirm"
      role="alertdialog"
      tabIndex={-1}
      aria-labelledby="chat-confirm-title"
      aria-describedby="chat-confirm-input"
      onKeyDown={(e) => {
        if (e.key === 'Escape') {
          e.stopPropagation();
          pending.answer(false);
        }
      }}
    >
      <p className="chat-confirm-title" id="chat-confirm-title">
        <ShieldAlert size={15} aria-hidden />
        {t('ai.tools.confirmTitle', {
          connector: pending.tool.connectorName,
          action: pending.tool.title,
        })}
      </p>
      <pre className="chat-confirm-input" id="chat-confirm-input">
        {prettyInput(pending.call.arguments)}
      </pre>
      <div className="chat-confirm-buttons">
        <button type="button" className="btn small" onClick={() => pending.answer(false)}>
          {t('ai.tools.refuse')}
        </button>
        <button type="button" className="btn small primary" onClick={() => pending.answer(true)}>
          {t('ai.tools.allow')}
        </button>
      </div>
    </div>
  );
}

/** Journal des actions des outils (réglages IA) : le plus récent d'abord, effaçable. */
export function ToolLog() {
  const t = useT();
  const locale = useLocale();
  const [entries, setEntries] = useState<ToolLogEntry[] | null>(null);
  useEffect(() => {
    void backend
      .aiToolLog()
      .then(setEntries)
      .catch(() => setEntries([]));
  }, []);
  const clear = async () => {
    if (
      !(await askConfirm({
        title: t('ai.tools.clearLogTitle'),
        confirmLabel: t('ai.tools.clearLog'),
        danger: true,
      }))
    )
      return;
    await backend.aiToolLogClear();
    setEntries([]);
  };
  if (!entries) return null;
  return (
    <div className="tool-log">
      <h3>{t('ai.tools.logTitle')}</h3>
      <p className="hint">{t('ai.tools.logHint')}</p>
      {entries.length ? (
        <ul className="tool-log-list">
          {entries.map((e, i) => (
            <li key={`${e.at}-${i}`} className={`tool-log-entry ${e.outcome}`}>
              <span className="tool-log-when faint">
                {new Date(e.at).toLocaleString(locale, { dateStyle: 'short', timeStyle: 'short' })}
              </span>
              <span className="tool-log-what">
                {e.write ? <PencilLine size={12} aria-hidden /> : <Eye size={12} aria-hidden />}
                <code>{e.tool}</code>
              </span>
              <span className="tool-log-outcome">
                {e.outcome === 'run'
                  ? e.ok
                    ? t('ai.tools.outcome.ok')
                    : t('ai.tools.outcome.failed', { code: e.error ?? '' })
                  : t(`ai.tools.outcome.${e.outcome}`)}
              </span>
              <code className="tool-log-input faint" title={e.input}>
                {e.input}
              </code>
            </li>
          ))}
        </ul>
      ) : (
        <p className="faint">{t('ai.tools.emptyLog')}</p>
      )}
      {entries.length > 0 && (
        <button type="button" className="btn small ghost" onClick={() => void clear()}>
          <Trash2 size={13} aria-hidden /> {t('ai.tools.clearLog')}
        </button>
      )}
    </div>
  );
}
