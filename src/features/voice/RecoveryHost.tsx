import { useEffect, useState } from 'react';
import { Modal } from '@/bestiaire/Modal';
import { describeError, useLocale, useT } from '@/i18n';
import { formatSize } from '@/lib/attachments';
import { backend } from '@/lib/backend';
import type { Recording } from '@/lib/recordings';
import { toast } from '@/store/toasts';
import { useWorkspace } from '@/store/workspace';
import { recoverRecording } from './notes';
import { activeRecordings, RECORDINGS_CHANGED } from './recorder';
import './voice.css';

/**
 * Enregistrements interrompus (#321) : cherchés au lancement, et quand un bloc qui enregistrait
 * disparaît. Rien n'est jeté sans que l'utilisateur le demande.
 */
export function RecoveryHost() {
  const t = useT();
  const locale = useLocale();
  const [found, setFound] = useState<Recording[]>([]);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let alive = true;
    const check = () =>
      backend
        .recordingsPending()
        .then((list) => {
          if (alive) setFound(list.filter((r) => !activeRecordings.has(r.id)));
        })
        .catch(() => undefined);
    void check();
    window.addEventListener(RECORDINGS_CHANGED, check);
    return () => {
      alive = false;
      window.removeEventListener(RECORDINGS_CHANGED, check);
    };
  }, []);

  if (!found.length) return null;

  const remove = (id: string) => setFound((list) => list.filter((r) => r.id !== id));
  const recover = async (list: Recording[]) => {
    setBusy(true);
    let last: string | null = null;
    let count = 0;
    for (const recording of list) {
      try {
        last = (await recoverRecording(recording)).id;
        count++;
        remove(recording.id);
      } catch (error) {
        toast(describeError(error), 'error');
      }
    }
    setBusy(false);
    if (count) {
      await useWorkspace.getState().refresh([]);
      if (last) useWorkspace.getState().open(last);
      toast(t('voice.recovery.recovered', { count }), 'success');
    }
  };
  const discard = async (id: string) => {
    await backend.recordingDiscard(id).catch((e: unknown) => toast(describeError(e), 'error'));
    remove(id);
  };

  return (
    <Modal
      open
      onClose={() => setFound([])}
      title={t('voice.recovery.title', { count: found.length })}
      closeLabel={t('common.close')}
      footer={
        <>
          <button className="btn" onClick={() => setFound([])} disabled={busy}>
            {t('voice.recovery.later')}
          </button>
          <button className="btn primary" onClick={() => void recover(found)} disabled={busy}>
            {t('voice.recovery.recover')}
          </button>
        </>
      }
    >
      <div className="modal-body">
        <p className="hint">{t('voice.recovery.hint', { count: found.length })}</p>
        <ul className="voice-recovery-list">
          {found.map((r) => (
            <li key={r.id}>
              <span>
                {t('voice.recovery.item', {
                  date: new Date(r.startedAt).toLocaleString(locale, {
                    dateStyle: 'medium',
                    timeStyle: 'short',
                  }),
                  size: formatSize(r.size),
                })}
              </span>
              <button
                type="button"
                className="btn"
                disabled={busy}
                onClick={() => void recover([r])}
              >
                {t('voice.recovery.recover')}
              </button>
              <button
                type="button"
                className="btn ghost"
                disabled={busy}
                onClick={() => void discard(r.id)}
              >
                {t('voice.recovery.discard')}
              </button>
            </li>
          ))}
        </ul>
      </div>
    </Modal>
  );
}
