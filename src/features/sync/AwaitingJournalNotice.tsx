import { useState } from 'react';
import { holdFocus } from '@/app/focus';
import { describeError, useLocale, useT } from '@/i18n';
import { backend } from '@/lib/backend';
import { useLibrary } from '@/store/library';
import { toast, useToasts } from '@/store/toasts';
import { useWorkspace } from '@/store/workspace';

/**
 * Avis d'une page reçue d'un autre appareil avant son journal (#646), commun au document, au
 * carnet et au diagramme : la page se lit et ne s'écrit pas. L'attente peut ne jamais finir
 * (appareil d'origine perdu, journal jamais copié) : « Faire une copie modifiable » crée une page
 * sœur neuve avec le contenu présent ici, et l'ouvre (#649). L'original continue d'attendre.
 */
export function AwaitingJournalNotice({
  pageId,
  title,
  message,
}: {
  pageId: string;
  /** Titre de la page, repris dans celui de la copie. */
  title: string;
  /** Texte propre au type de la page (« Ce carnet arrive d'un autre appareil… »). */
  message: string;
}) {
  const t = useT();
  const locale = useLocale();
  const [running, setRunning] = useState(false);

  const copy = async () => {
    if (running) return;
    setRunning(true);
    try {
      const date = new Date().toLocaleDateString(locale, { dateStyle: 'long' });
      const { page, missingPages } = await backend.copyAwaitingPage(
        pageId,
        t('pages.awaiting.copyTitle', { title: title || t('common.untitled'), date }),
      );
      await useWorkspace.getState().refresh([]);
      await useLibrary.getState().load();
      useWorkspace.getState().open(page.id);
      // La copie s'ouvre à la place de l'original : le bouton disparaît avec lui, et le focus va
      // au contenu de la copie (le texte d'un document dès qu'il est là, sinon la surface de la
      // page), jamais à `<body>` (docs/UI.md §4).
      holdFocus(null);
      if (missingPages > 0)
        // Plus long qu'un message ordinaire : il dit ce que la copie n'a pas.
        useToasts.getState().push(
          {
            kind: 'info',
            message: t('pages.awaiting.missing', {
              count: missingPages,
              n: missingPages.toLocaleString(locale),
            }),
          },
          10000,
        );
      else toast(t('pages.awaiting.copied'), 'success');
    } catch (error) {
      toast(describeError(error), 'error');
      setRunning(false);
    }
  };

  return (
    <div className="page-notice page-notice-action" role="status">
      <p>{message}</p>
      {/* Pas de `disabled` pendant la copie : un bouton désactivé perd le focus. Il dit son état
          et ignore les clics. */}
      <button
        type="button"
        className="btn small"
        aria-disabled={running || undefined}
        onClick={() => void copy()}
      >
        {t('pages.awaiting.copy')}
      </button>
    </div>
  );
}
