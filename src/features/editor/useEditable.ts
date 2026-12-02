import type { Editor } from '@tiptap/core';
import { useCallback, useSyncExternalStore } from 'react';

declare module '@tiptap/core' {
  interface EditorEvents {
    /** Éditeur rendu modifiable ou non sans `update` (gel de `editorFreeze.ts`). */
    editable: { editor: Editor };
  }
}

/**
 * L'éditeur est-il modifiable, relu à chaque `update` (`setEditable` en émet un : action de l'IA),
 * à chaque `transaction`, et à l'évènement `editable` du gel (« Alléger », déplacement d'image) ?
 */
export function useEditable(editor: Editor): boolean {
  const subscribe = useCallback(
    (onChange: () => void) => {
      editor.on('update', onChange);
      editor.on('transaction', onChange);
      editor.on('editable', onChange);
      return () => {
        editor.off('update', onChange);
        editor.off('transaction', onChange);
        editor.off('editable', onChange);
      };
    },
    [editor],
  );
  return useSyncExternalStore(subscribe, () => editor.isEditable);
}
