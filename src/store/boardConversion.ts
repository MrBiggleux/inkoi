import { create } from 'zustand';
import { describeError, t } from '@/i18n';
import { backend } from '@/lib/backend';
import type { ConversionReport } from '@/features/whiteboard/fromDiagram';
import { useToasts } from './toasts';
import { useWorkspace } from './workspace';

/*
 * « Convertir en tableau blanc » (ADR 0023 § 5, lot W1.6) : l'état d'une conversion, pour le menu
 * de la page qui la lance et la fenêtre qui en rend compte (`BoardConvertDialog`).
 *
 * Une conversion à la fois : la fenêtre s'ouvre dès le départ (« Conversion en cours… ») et
 * montre le compte rendu à l'arrivée. Fermée avant la fin, elle laisse la conversion finir, et
 * une annonce dit que le tableau est créé. Un refus se dit par une annonce d'erreur, une seule,
 * et rien n'a été créé.
 *
 * Astuce React : l'action vit dans le magasin, pas dans un effet de la fenêtre. Un effet se
 * relance au remontage (mode strict en développement) et convertirait deux fois.
 */
interface BoardConversionState {
  /** `working` : en route ; `done` : compte rendu à lire ; `idle` : rien d'ouvert. */
  status: 'idle' | 'working' | 'done';
  /** Fenêtre fermée pendant la conversion : la fin se dit par une annonce. */
  dismissed: boolean;
  /** Le tableau créé. */
  page: { id: string; title: string } | null;
  report: ConversionReport | null;
  /** Convertit la page Diagramme `pageId` ; sans effet si une conversion est déjà en route. */
  convert: (pageId: string) => Promise<void>;
  /** Ferme la fenêtre. */
  close: () => void;
  /** Ouvre le tableau créé et ferme la fenêtre. */
  openBoard: () => void;
}

const idle = { status: 'idle', dismissed: false, page: null, report: null } as const;

export const useBoardConversion = create<BoardConversionState>((set, get) => ({
  ...idle,

  async convert(pageId) {
    if (get().status === 'working') return;
    set({ ...idle, status: 'working' });
    // Chargé à la demande : la conversion tire la bibliothèque de formes des diagrammes.
    const loading = import('@/features/whiteboard/convertBoard');
    try {
      const { convertBoard } = await loading;
      const { page, report } = await convertBoard(pageId, useWorkspace.getState().pages, t);
      // La copie prend sa place dans l'arbre, juste après l'original.
      useWorkspace.setState({ pages: await backend.listPages() });
      const created = { id: page.id, title: page.title };
      if (!get().dismissed) return set({ status: 'done', page: created, report });
      set(idle);
      useToasts.getState().push(
        {
          kind: 'success',
          message: t('whiteboard.convert.doneToast', { title: page.title }),
          action: {
            label: t('whiteboard.convert.open'),
            run: () => useWorkspace.getState().open(page.id),
          },
        },
        8000,
      );
    } catch (error) {
      set(idle);
      const refusal = await loading.then(
        ({ BoardNotConvertible }) => (error instanceof BoardNotConvertible ? error.reason : null),
        () => null,
      );
      useToasts.getState().push({
        kind: 'error',
        message: refusal
          ? t(`whiteboard.convert.refused.${refusal}`)
          : t('whiteboard.convert.failed', { reason: describeError(error) }),
      });
    }
  },

  close() {
    set(get().status === 'working' ? { dismissed: true } : idle);
  },

  openBoard() {
    const { page } = get();
    set(idle);
    if (page) useWorkspace.getState().open(page.id);
  },
}));
