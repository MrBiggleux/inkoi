import { create } from 'zustand';
import { useLibrary } from './library';

/** Page dont la description est en cours d'écriture (une seule à la fois). */
export const useDescriptionEditor = create<{
  editing: string | null;
  edit: (pageId: string | null) => void;
}>((set) => ({
  editing: null,
  edit: (editing) => set({ editing }),
}));

/** Écrire la description d'une page : l'affiche si elle était masquée, puis l'ouvre. */
export function editDescription(pageId: string) {
  const description = useLibrary.getState().metas.get(pageId)?.description;
  if (description?.hidden)
    void useLibrary.getState().setDescription(pageId, { ...description, hidden: false });
  useDescriptionEditor.getState().edit(pageId);
}
