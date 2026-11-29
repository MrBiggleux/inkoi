import { create } from 'zustand';

/**
 * Emplacement de la barre d'outils du document, sur la coque, entre la barre de titre et la
 * surface de contenu (ADR 0019 §2) : `App` le pose, l'éditeur ouvert y rend sa barre par un portail.
 * Module léger, sans éditeur : il reste dans le morceau principal de l'application.
 *
 * Astuce React : `createPortal` rend un composant ailleurs dans le DOM tout en le gardant dans
 * l'arbre React de son parent (contexte, état) ; c'est l'équivalent d'un `cdkPortal` d'Angular.
 */
export const useToolbarSlot = create<{
  element: HTMLElement | null;
  set: (element: HTMLElement | null) => void;
}>((set) => ({ element: null, set: (element) => set({ element }) }));

export function ToolbarSlot() {
  const set = useToolbarSlot((s) => s.set);
  return <div className="doc-toolbar-slot" ref={set} />;
}
