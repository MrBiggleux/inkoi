import type { Editor } from '@tiptap/core';
import { create } from 'zustand';

/**
 * Éditeur du document ouvert (#82), pour les panneaux qui le lisent sans en faire partie
 * (Sommaire). Posé par `DocumentEditor` à son montage, retiré à son démontage.
 */
export const useActiveEditor = create<{ editor: Editor | null }>(() => ({ editor: null }));
