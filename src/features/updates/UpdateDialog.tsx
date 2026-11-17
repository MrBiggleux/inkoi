import {
  CircleArrowUp,
  Download,
  ExternalLink,
  LoaderCircle,
  ShieldAlert,
  ShieldCheck,
} from 'lucide-react';
import { motion } from 'motion/react';
import { Modal } from '@/bestiaire/Modal';
import { formatSize } from '@/lib/attachments';
import { backend } from '@/lib/backend';
import { describeError, useLocale, useT } from '@/i18n';
import { useUpdates } from '@/store/updates';
import { UpdateNotes } from './UpdateNotes';
import './updates.css';

/**
 * Nouvelle version de Notylus (#72, reprise de Gitsune) : notes, taille, vérification
 * (empreinte, signature), puis « Installer et redémarrer » (téléchargement avec progression,
 * installateur lancé, Notylus se ferme), « Plus tard » ou « Ignorer cette version ». Chargée à
 * la demande (`React.lazy`, voir `App.tsx`).
 */
export default function UpdateDialog() {
  const t = useT();
  const locale = useLocale();
  const open = useUpdates((s) => s.dialogOpen);
  const info = useUpdates((s) => s.info);
  const phase = useUpdates((s) => s.phase);
  const progress = useUpdates((s) => s.progress);
  const error = useUpdates((s) => s.error);
  const busy = phase === 'downloading' || phase === 'installing' || phase === 'restarting';
  const close = () => useUpdates.getState().showDialog(false);

  if (!info) {
    return (
      <Modal open={open} title={t('updates.title')} onClose={close}>
        <div className="modal-body">
          <p className="muted">{t('updates.upToDate')}</p>
        </div>
      </Modal>
    );
  }

  const date = info.date
    ? new Date(`${info.date}T12:00:00`).toLocaleDateString(locale, { dateStyle: 'long' })
    : null;
  const action = !info.file
    ? t('updates.openSite')
    : info.installs
      ? t('updates.installRestart')
      : t('updates.downloadOpen');

  return (
    <Modal
      open={open}
      title={
        <span className="update-title">
          <CircleArrowUp size={18} aria-hidden />
          {t('updates.available', { version: info.version })}
        </span>
      }
      // Pendant l'installation, la fenêtre reste ouverte : l'avancement est la seule nouvelle.
      onClose={busy ? () => undefined : close}
      width={620}
      className="update-dialog"
      footer={
        <>
          <button
            type="button"
            className="btn ghost"
            disabled={busy}
            onClick={() => {
              useUpdates.getState().skip();
              close();
            }}
          >
            {t('updates.skip')}
          </button>
          <span className="grow" />
          <button type="button" className="btn" disabled={busy} onClick={close}>
            {t('updates.later')}
          </button>
          <button
            type="button"
            className="btn primary"
            data-autofocus
            disabled={busy || phase === 'opened'}
            onClick={() => void useUpdates.getState().install()}
          >
            {busy ? (
              <LoaderCircle size={14} className="spin" aria-hidden />
            ) : info.file ? (
              <Download size={14} aria-hidden />
            ) : (
              <ExternalLink size={14} aria-hidden />
            )}
            {action}
          </button>
        </>
      }
    >
      <div className="modal-body">
        <div className="update-meta">
          <span className="update-chip">{t('updates.from', { version: info.current })}</span>
          {info.prerelease && <span className="update-chip warn">{t('updates.prerelease')}</span>}
          {date && <span className="faint">{date}</span>}
          {info.file && (
            <span className="faint">
              {info.file.name} · {formatSize(info.file.size)}
            </span>
          )}
          <span className="grow" />
          {info.file &&
            (info.signed ? (
              <span className="update-chip ok" title={t('updates.signedHint')}>
                <ShieldCheck size={11} aria-hidden /> {t('updates.signed')}
              </span>
            ) : (
              <span className="update-chip" title={t('updates.checksumHint')}>
                <ShieldAlert size={11} aria-hidden /> {t('updates.checksum')}
              </span>
            ))}
        </div>

        {phase !== 'idle' && (
          <motion.div
            className="update-progress"
            role="status"
            initial={{ opacity: 0, height: 0 }}
            animate={{ opacity: 1, height: 'auto' }}
          >
            <div className="update-progress-text">
              {phase === 'downloading' &&
                t('updates.downloading', { percent: Math.round(progress * 100) })}
              {phase === 'installing' && t('updates.installing')}
              {phase === 'restarting' && t('updates.restarting')}
              {phase === 'opened' && t('updates.opened')}
            </div>
            <div
              className="update-bar"
              role="progressbar"
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={Math.round((phase === 'downloading' ? progress : 1) * 100)}
            >
              <motion.div
                className="update-bar-fill"
                animate={{
                  width: `${Math.round((phase === 'downloading' ? progress : 1) * 100)}%`,
                }}
                transition={{ ease: 'easeOut', duration: 0.2 }}
              />
            </div>
          </motion.div>
        )}
        {error != null && (
          <p className="update-error" role="alert">
            {describeError(error)}
          </p>
        )}

        <div className="update-notes">
          {info.notes.trim() ? (
            <UpdateNotes source={info.notes} />
          ) : (
            <p className="muted">{t('updates.noNotes')}</p>
          )}
        </div>
        <button
          type="button"
          className="btn ghost small update-site"
          onClick={() => void backend.openUrl(info.pageUrl)}
        >
          {t('updates.site')} <ExternalLink size={11} aria-hidden />
        </button>
      </div>
    </Modal>
  );
}
