import { create } from 'zustand';
import { readSession, type BookReviewSession } from '@/features/book/review';
import { useReview } from './review';
import { useWorkspace } from './workspace';

/** Séance gardée sur l'appareil, pour reprendre la relecture plus tard. */
const STORAGE_KEY = 'inkoi.bookReview';

function save(session: BookReviewSession | null) {
  try {
    if (session) localStorage.setItem(STORAGE_KEY, JSON.stringify(session));
    else localStorage.removeItem(STORAGE_KEY);
  } catch {
    // Stockage indisponible : la séance vit le temps de la session.
  }
}

function load(): BookReviewSession | null {
  try {
    return readSession(localStorage.getItem(STORAGE_KEY));
  } catch {
    return null;
  }
}

interface BookReviewStore {
  /** Séance en cours ou interrompue (une seule à la fois). */
  session: BookReviewSession | null;
  /** Barre d'avancement affichée (séance en cours, pas interrompue). */
  active: boolean;
  begin: (session: BookReviewSession) => void;
  /** Reprend une séance interrompue, à la partie où elle s'était arrêtée. */
  resume: () => void;
  next: () => void;
  /** Interrompt : la séance est gardée, la page en cours reste telle quelle. */
  pause: () => void;
  finish: () => void;
}

/** Ouvre la partie en cours et demande sa relecture (lancée par son éditeur une fois prêt). */
function openPart(session: BookReviewSession) {
  const part = session.parts[session.index];
  useWorkspace.getState().open(part.id);
  useReview.getState().request(part.id);
}

/**
 * Relecture d'un livre partie par partie (L1.12) : chaque partie s'ouvre et sa relecture part
 * d'elle-même (« Relire et corriger », #103) ; l'auteur passe à la suivante quand il veut.
 */
export const useBookReview = create<BookReviewStore>((set, get) => ({
  session: load(),
  active: false,
  begin(session) {
    save(session);
    set({ session, active: true });
    openPart(session);
  },
  resume() {
    const session = get().session;
    if (!session) return;
    set({ active: true });
    openPart(session);
  },
  next() {
    const session = get().session;
    if (!session) return;
    if (session.index + 1 >= session.parts.length) return get().finish();
    const next = { ...session, index: session.index + 1 };
    save(next);
    set({ session: next });
    openPart(next);
  },
  pause() {
    set({ active: false });
  },
  finish() {
    save(null);
    set({ session: null, active: false });
  },
}));
