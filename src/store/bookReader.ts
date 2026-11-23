import { create } from 'zustand';

/** Mode lecture d'un livre : livre ouvert et partie où commencer (sinon la dernière lue). */
interface BookReaderState {
  bookId: string | null;
  startId: string | null;
  open: (bookId: string, startId?: string | null) => void;
  close: () => void;
}

export const useBookReader = create<BookReaderState>((set) => ({
  bookId: null,
  startId: null,
  open: (bookId, startId = null) => set({ bookId, startId }),
  close: () => set({ bookId: null, startId: null }),
}));
