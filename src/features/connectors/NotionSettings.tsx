import { Check, ExternalLink, FileInput, KeyRound, Trash2 } from 'lucide-react';
import { lazy, Suspense, useState } from 'react';
import { askConfirm } from '@/bestiaire/confirm';
import { describeError } from '@/lib/backend';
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
        `Connecté à Notion${me.workspace ? ` : ${me.workspace}` : ''}${me.name ? ` (${me.name})` : ''}`,
        'success',
      );
    });

  const test = () =>
    run(async () => {
      const me = await testNotion();
      toast(`Connexion réussie${me.workspace ? ` : ${me.workspace}` : ''}`, 'success');
    });

  const forget = () =>
    run(async () => {
      const ok = await askConfirm({
        title: 'Oublier le jeton Notion ?',
        message: 'Il est retiré du trousseau du système. Les pages déjà importées restent.',
        confirmLabel: 'Oublier',
        danger: true,
      });
      if (ok) await useNotion.getState().forgetToken();
    });

  return (
    <div className="notion-settings">
      <ol className="notion-guide">
        <li>
          Créez une intégration <strong>interne</strong> sur la page des intégrations de Notion,
          avec la seule capacité « Lire le contenu ».{' '}
          <button className="btn ghost small" onClick={() => void openExternal(INTEGRATIONS_URL)}>
            Ouvrir la page des intégrations <ExternalLink size={12} aria-hidden />
          </button>
        </li>
        <li>Copiez son « secret d'intégration interne » et collez-le ci-dessous.</li>
        <li>
          Dans Notion, sur chaque page ou base à importer : menu ⋯ › Connexions › ajoutez
          l'intégration. Ses sous-pages suivent.
        </li>
      </ol>

      <form
        className="notion-token"
        onSubmit={(e) => {
          e.preventDefault();
          if (token.trim()) void save();
        }}
      >
        <label className="field full">
          <span>{hasToken ? 'Remplacer le jeton' : "Secret d'intégration"}</span>
          <input
            className="input"
            type="password"
            autoComplete="off"
            spellCheck={false}
            value={token}
            placeholder={hasToken ? 'Jeton enregistré au trousseau' : 'ntn_…'}
            onChange={(e) => setToken(e.target.value)}
          />
        </label>
        <button className="btn primary" type="submit" disabled={busy || !token.trim()}>
          <KeyRound size={15} /> Enregistrer
        </button>
      </form>

      {hasToken && (
        <>
          <p className="hint notion-saved">
            <Check size={14} aria-hidden /> Jeton rangé dans le trousseau du système ; il n'est
            jamais réaffiché. Lecture seule : rien n'est envoyé vers Notion.
          </p>
          <div className="data-actions">
            <button className="btn primary" onClick={() => setChoosing(true)} disabled={busy}>
              <FileInput size={15} /> Choisir les pages à importer…
            </button>
            <button className="btn" onClick={test} disabled={busy}>
              Tester la connexion
            </button>
            <button className="btn" onClick={forget} disabled={busy}>
              <Trash2 size={15} /> Oublier le jeton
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
