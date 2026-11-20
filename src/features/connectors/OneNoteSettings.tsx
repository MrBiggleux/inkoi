import { Check, ExternalLink, FileInput, LogIn, LogOut, X } from 'lucide-react';
import { lazy, Suspense, useState } from 'react';
import { askConfirm } from '@/bestiaire/confirm';
import { describeError, useT } from '@/i18n';
import { openExternal } from '@/lib/links';
import { useOneNote } from '@/lib/onenote';
import { toast } from '@/store/toasts';
import './notion.css';

// Fenêtre de choix des sections : chargée à sa première ouverture.
const OneNoteImportDialog = lazy(() => import('./OneNoteImportDialog'));

const PORTAL_URL =
  'https://entra.microsoft.com/#view/Microsoft_AAD_RegisteredApps/ApplicationsListBlade';

/**
 * Réglages du connecteur OneNote (#299) : guide d'inscription de l'application dans Microsoft
 * Entra, identifiant d'application, connexion dans le navigateur, puis choix des sections.
 */
export function OneNoteSettings() {
  const t = useT();
  const config = useOneNote((s) => s.config);
  const connecting = useOneNote((s) => s.connecting);
  const [clientId, setClientId] = useState(config.clientId);
  const [busy, setBusy] = useState(false);
  const [choosing, setChoosing] = useState(false);

  const run = async (task: () => Promise<void>) => {
    setBusy(true);
    try {
      await task();
    } catch (error) {
      toast(describeError(error), 'error');
    } finally {
      setBusy(false);
    }
  };

  const save = () =>
    run(async () => {
      await useOneNote.getState().saveClientId(clientId);
      toast(t('onenote.settings.saved'), 'success');
    });

  const connect = () =>
    run(async () => {
      await useOneNote.getState().connect();
      toast(t('onenote.settings.connected'), 'success');
    });

  const disconnect = () =>
    run(async () => {
      const ok = await askConfirm({
        title: t('onenote.settings.disconnectTitle'),
        message: t('onenote.settings.disconnectMessage'),
        confirmLabel: t('onenote.settings.disconnect'),
        danger: true,
      });
      if (ok) await useOneNote.getState().disconnect();
    });

  if (config.connected)
    return (
      <div className="notion-settings">
        <p className="hint notion-saved">
          <Check size={14} aria-hidden />{' '}
          {t('onenote.settings.connectedAs', {
            account: config.account?.name ?? t('onenote.settings.connectedAccount'),
          })}
        </p>
        <div className="data-actions">
          <button className="btn primary" onClick={() => setChoosing(true)} disabled={busy}>
            <FileInput size={15} /> {t('onenote.settings.choose')}
          </button>
          <button className="btn" onClick={() => void disconnect()} disabled={busy}>
            <LogOut size={15} /> {t('onenote.settings.disconnect')}
          </button>
        </div>
        {choosing && (
          <Suspense fallback={null}>
            <OneNoteImportDialog onClose={() => setChoosing(false)} />
          </Suspense>
        )}
      </div>
    );

  return (
    <div className="notion-settings">
      <ol className="notion-guide">
        <li>
          {t('onenote.settings.guideRegister')}{' '}
          <button className="btn ghost small" onClick={() => void openExternal(PORTAL_URL)}>
            {t('onenote.settings.openPortal')} <ExternalLink size={12} aria-hidden />
          </button>
        </li>
        <li>{t('onenote.settings.guideRedirect')}</li>
        <li>{t('onenote.settings.guidePermissions')}</li>
        <li>{t('onenote.settings.guideCopy')}</li>
      </ol>
      <form
        className="notion-token"
        onSubmit={(e) => {
          e.preventDefault();
          void save();
        }}
      >
        <label className="field full">
          <span>{t('onenote.settings.clientId')}</span>
          <input
            className="input"
            autoComplete="off"
            spellCheck={false}
            value={clientId}
            placeholder="00000000-0000-0000-0000-000000000000"
            onChange={(e) => setClientId(e.target.value)}
          />
        </label>
        <button
          className="btn"
          type="submit"
          disabled={busy || clientId.trim() === config.clientId}
        >
          {t('onenote.settings.save')}
        </button>
      </form>
      {config.clientId && (
        <div className="data-actions">
          {connecting ? (
            <>
              <span className="hint">{t('onenote.settings.connecting')}</span>
              <button className="btn" onClick={() => void useOneNote.getState().cancelConnect()}>
                <X size={15} /> {t('onenote.settings.cancel')}
              </button>
            </>
          ) : (
            <button className="btn primary" onClick={() => void connect()} disabled={busy}>
              <LogIn size={15} /> {t('onenote.settings.connect')}
            </button>
          )}
        </div>
      )}
    </div>
  );
}
