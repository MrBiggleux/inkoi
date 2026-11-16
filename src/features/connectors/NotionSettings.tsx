import { Check, ExternalLink, FileInput, KeyRound, Trash2 } from 'lucide-react';
import { lazy, Suspense, useState } from 'react';
import { askConfirm } from '@/bestiaire/confirm';
import { describeError, useT } from '@/i18n';
import { openExternal } from '@/lib/links';
import { testNotion, useNotion } from '@/lib/notion';
import { toast } from '@/store/toasts';
import './notion.css';

// Astuce React : la fenêtre de choix (arbre, import) n'est chargée qu'à sa première ouverture,
// comme un module Angular chargé à la demande.
const NotionImportDialog = lazy(() => import('./NotionImportDialog'));

const INTEGRATIONS_URL = 'https://www.notion.so/profile/integrations';

/**
 * Réglages du connecteur Notion : guide de création de l'intégration, jeton (rangé au trousseau
 * du système, jamais réaffiché), test, puis choix des pages à importer.
 */
export function NotionSettings() {
  const t = useT();
  const hasToken = useNotion((s) => s.hasToken);
  const [token, setToken] = useState('');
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
      await useNotion.getState().saveToken(token);
      setToken('');
      const me = await testNotion();
      toast(
        `${t('notion.settings.connected')}${me.workspace ? t('notion.settings.workspace', { workspace: me.workspace }) : ''}${me.name ? t('notion.settings.user', { name: me.name }) : ''}`,
        'success',
      );
    });

  const test = () =>
    run(async () => {
      const me = await testNotion();
      toast(
        `${t('notion.settings.testOk')}${me.workspace ? t('notion.settings.workspace', { workspace: me.workspace }) : ''}`,
        'success',
      );
    });

  const forget = () =>
    run(async () => {
      const ok = await askConfirm({
        title: t('notion.settings.forgetTitle'),
        message: t('notion.settings.forgetMessage'),
        confirmLabel: t('notion.settings.forget'),
        danger: true,
      });
      if (ok) await useNotion.getState().forgetToken();
    });

  return (
    <div className="notion-settings">
      <ol className="notion-guide">
        <li>
          {t('notion.settings.guideCreateBefore')}
          <strong>{t('notion.settings.guideCreateInternal')}</strong>
          {t('notion.settings.guideCreateAfter')}{' '}
          <button className="btn ghost small" onClick={() => void openExternal(INTEGRATIONS_URL)}>
            {t('notion.settings.openIntegrations')} <ExternalLink size={12} aria-hidden />
          </button>
        </li>
        <li>{t('notion.settings.guideCopy')}</li>
        <li>{t('notion.settings.guideShare')}</li>
      </ol>

      <form
        className="notion-token"
        onSubmit={(e) => {
          e.preventDefault();
          if (token.trim()) void save();
        }}
      >
        <label className="field full">
          <span>{hasToken ? t('notion.settings.replaceToken') : t('notion.settings.secret')}</span>
          <input
            className="input"
            type="password"
            autoComplete="off"
            spellCheck={false}
            value={token}
            placeholder={hasToken ? t('notion.settings.tokenSaved') : 'ntn_…'}
            onChange={(e) => setToken(e.target.value)}
          />
        </label>
        <button className="btn primary" type="submit" disabled={busy || !token.trim()}>
          <KeyRound size={15} /> {t('notion.settings.save')}
        </button>
      </form>

      {hasToken && (
        <>
          <p className="hint notion-saved">
            <Check size={14} aria-hidden /> {t('notion.settings.savedHint')}
          </p>
          <div className="data-actions">
            <button className="btn primary" onClick={() => setChoosing(true)} disabled={busy}>
              <FileInput size={15} /> {t('notion.settings.choose')}
            </button>
            <button className="btn" onClick={test} disabled={busy}>
              {t('notion.settings.test')}
            </button>
            <button className="btn" onClick={forget} disabled={busy}>
              <Trash2 size={15} /> {t('notion.settings.forgetToken')}
            </button>
          </div>
        </>
      )}

      {choosing && (
        <Suspense fallback={null}>
          <NotionImportDialog onClose={() => setChoosing(false)} />
        </Suspense>
      )}
    </div>
  );
}
