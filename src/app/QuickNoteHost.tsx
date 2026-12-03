import { lazy, Suspense, useEffect, useState } from 'react';
import { Modal } from '@/bestiaire/Modal';
import { useT } from '@/i18n';
import { autoTranscribePage } from '@/features/voice/autoTranscribe';
import { backend } from '@/lib/backend';
import { useShortcut } from '@/lib/hooks';
import { useToasts } from '@/store/toasts';
import { useWorkspace } from '@/store/workspace';

const QuickNote = lazy(() =>
  import('@/features/quicknote/QuickNote').then((m) => ({ default: m.QuickNote })),
);

/**
 * Note rapide côté fenêtre principale (#298) : raccourci, relecture de l'arbre après une note
 * (toast « Ouvrir ») et, dans la démo, la fenêtre simulée (le navigateur n'a pas de seconde
 * fenêtre : le moteur de démonstration envoie `inkoi:quick-note-show` / `-hide`).
 */
export function QuickNoteHost() {
  const t = useT();
  const [simulated, setSimulated] = useState(false);

  useShortcut('quickNote', () => void backend.quickNoteShow());

  useEffect(() => {
    const show = () => setSimulated(true);
    const hide = () => setSimulated(false);
    window.addEventListener('inkoi:quick-note-show', show);
    window.addEventListener('inkoi:quick-note-hide', hide);
    const stop = backend.onQuickNoteSaved((pageId) => {
      // Ses notes vocales : la file de transcription est dans cette fenêtre, pas dans la sienne.
      void autoTranscribePage(pageId).catch(() => undefined);
      void useWorkspace
        .getState()
        .refresh([])
        .then(() => {
          const { pages } = useWorkspace.getState();
          const page = pages.find((p) => p.id === pageId);
          const parent = pages.find((p) => p.id === page?.parentId);
          useToasts.getState().push({
            kind: 'success',
            message: t('shell.quickNote.saved', {
              place: parent?.title || t('shell.quickNote.defaultFolder'),
            }),
            action: {
              label: t('shell.quickNote.open'),
              run: () => useWorkspace.getState().open(pageId),
            },
          });
        });
    });
    return () => {
      window.removeEventListener('inkoi:quick-note-show', show);
      window.removeEventListener('inkoi:quick-note-hide', hide);
      stop();
    };
  }, [t]);

  return (
    <Modal
      open={simulated}
      title={t('shell.quickNote.title')}
      className="quick-note-modal"
      onClose={() => setSimulated(false)}
    >
      <Suspense fallback={<div className="loading-bar" />}>
        {simulated && (
          <QuickNote
            chrome={false}
            onClose={() => setSimulated(false)}
            onSaved={(page) => void backend.quickNoteSaved(page.id)}
          />
        )}
      </Suspense>
    </Modal>
  );
}
