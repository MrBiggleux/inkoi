import { Check, FileInput, KeyRound, Trash2 } from 'lucide-react';
import { lazy, Suspense, useState } from 'react';
import { askConfirm } from '@/bestiaire/confirm';
import { describeError, useT } from '@/i18n';
import { testCraft, useCraft } from '@/lib/craft';
import { toast } from '@/store/toasts';
import './notion.css';

// Astuce React : la fenêtre de choix n'est chargée qu'à sa première ouverture.
const CraftImportDialog = lazy(() => import('./CraftImportDialog'));

/**
 * Réglages du connecteur Craft (#326) : guide de création de la connexion API dans Craft,
 * adresse de l'API et jeton éventuel (rangés au trousseau du système, jamais réaffichés), test,
 * puis choix des documents à importer.
 */
export function CraftSettings() {
  const t = useT();
  const hasLink = useCraft((s) => s.hasLink);
  const hasToken = useCraft((s) => s.hasToken);
  const [link, setLink] = useState('');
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

  const test = async () => {
    const { documents } = await testCraft();
    toast(t('craft.settings.testOk', { count: documents }), 'success');
  };

  const save = () =>
    run(async () => {
      await useCraft.getState().save(link, token);
      setLink('');
      setToken('');
      await test();
    });

  const forget = () =>
    run(async () => {
      const ok = await askConfirm({
        title: t('craft.settings.forgetTitle'),
        message: t('craft.settings.forgetMessage'),
        confirmLabel: t('craft.settings.forget'),
        danger: true,
      });
      if (ok) await useCraft.getState().forget();
    });

  return (
    <div className="notion-settings">
      <ol className="notion-guide">
        <li>{t('craft.settings.guideCreate')}</li>
        <li>{t('craft.settings.guideCopy')}</li>
        <li>{t('craft.settings.guideToken')}</li>
      </ol>

      <form
        className="notion-token craft-connection"
        onSubmit={(e) => {
          e.preventDefault();
          if (link.trim() || token.trim()) void save();
        }}
      >
        <label className="field full">
          <span>{hasLink ? t('craft.settings.replaceLink') : t('craft.settings.link')}</span>
          <input
            className="input"
            type="password"
            autoComplete="off"
            spellCheck={false}
            value={link}
            placeholder={
              hasLink ? t('craft.settings.linkSaved') : 'https://connect.craft.do/links/…/api/v1'
            }
            onChange={(e) => setLink(e.target.value)}
          />
        </label>
        <label className="field full">
          <span>{hasToken ? t('craft.settings.replaceToken') : t('craft.settings.token')}</span>
          <input
            className="input"
            type="password"
            autoComplete="off"
            spellCheck={false}
            value={token}
            placeholder={hasToken ? t('craft.settings.tokenSaved') : t('craft.settings.optional')}
            onChange={(e) => setToken(e.target.value)}
          />
        </label>
        <button
          className="btn primary"
          type="submit"
          disabled={busy || (!link.trim() && !token.trim()) || (!hasLink && !link.trim())}
        >
          <KeyRound size={15} aria-hidden /> {t('craft.settings.save')}
        </button>
      </form>

      {hasLink && (
        <>
          <p className="hint notion-saved">
            <Check size={14} aria-hidden /> {t('craft.settings.savedHint')}
          </p>
          <div className="data-actions">
            <button className="btn primary" onClick={() => setChoosing(true)} disabled={busy}>
              <FileInput size={15} aria-hidden /> {t('craft.settings.choose')}
            </button>
            <button className="btn" onClick={() => void run(test)} disabled={busy}>
              {t('craft.settings.test')}
            </button>
            {hasToken && (
              <button
                className="btn"
                onClick={() => void run(() => useCraft.getState().removeToken())}
                disabled={busy}
              >
                {t('craft.settings.removeToken')}
              </button>
            )}
            <button className="btn" onClick={forget} disabled={busy}>
              <Trash2 size={15} aria-hidden /> {t('craft.settings.forgetConnection')}
            </button>
          </div>
        </>
      )}

      {choosing && (
        <Suspense fallback={null}>
          <CraftImportDialog onClose={() => setChoosing(false)} />
        </Suspense>
      )}
    </div>
  );
}
