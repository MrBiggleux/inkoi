import type { Editor } from '@tiptap/core';
import { closeHistory } from '@tiptap/pm/history';
import type { Transaction } from '@tiptap/pm/state';
import { ySyncPluginKey, yUndoPluginKey } from '@tiptap/y-tiptap';

/**
 * Réunit les transactions d'un même réglage (une teinte que l'on fait glisser) en **un seul pas
 * d'historique**, pour un document tenu en Yjs comme pour le contenu d'une ligne de base, qui garde
 * l'historique de ProseMirror. Sans cela, l'un coupe toutes les 500 ms et l'autre à chaque changement
 * de marque : des dizaines d'« Annuler » pour revenir à la couleur d'avant.
 *
 * Le groupe se ferme de lui-même à la première autre modification faite ici (frappe, annulation)
 * et quand la sélection change : il n'avale jamais ce qui n'est pas de lui. Une modification reçue d'un autre appareil ne le ferme
 * pas, elle n'entre pas dans l'historique.
 */
export interface UndoGroup {
  /** À appeler sur chaque transaction du réglage, avant de l'envoyer. */
  tag: (tr: Transaction) => Transaction;
  end: () => void;
}

interface YUndo {
  captureTimeout: number;
  stopCapturing: () => void;
}

const GROUP = 'inkoiUndoGroup';
/** Groupe ouvert de chaque éditeur : un seul à la fois, deux réglages ne se mélangent pas. */
const opened = new WeakMap<Editor, UndoGroup>();

export function undoGroup(editor: Editor, onEnd?: () => void): UndoGroup {
  let first: Transaction | null = null;
  let undo: YUndo | undefined;
  let timeout = 0;

  const watch = ({ transaction }: { transaction: Transaction }) => {
    if (transaction.getMeta(GROUP) === group) return;
    const y = transaction.getMeta(ySyncPluginKey) as
      { isChangeOrigin?: boolean; isUndoRedoOperation?: boolean } | undefined;
    if (y?.isChangeOrigin && !y.isUndoRedoOperation) return;
    // Autre sélection : le sélecteur resté ouvert règle autre chose, c'est un autre « Annuler ».
    if (!transaction.docChanged && transaction.selection.eq(editor.state.selection)) return;
    group.end();
  };

  const group: UndoGroup = {
    tag(tr) {
      if (first) {
        // Historique de ProseMirror : même pas que la première transaction du réglage.
        tr.setMeta('appendedTransaction', first);
      } else {
        opened.get(editor)?.end();
        opened.set(editor, group);
        first = closeHistory(tr);
        undo = (yUndoPluginKey.getState(editor.state) as { undoManager?: YUndo } | undefined)
          ?.undoManager;
        if (undo) {
          undo.stopCapturing();
          timeout = undo.captureTimeout;
          undo.captureTimeout = Infinity;
        }
        editor.on('beforeTransaction', watch);
      }
      return tr.setMeta(GROUP, group);
    },
    end() {
      if (!first) return;
      first = null;
      opened.delete(editor);
      editor.off('beforeTransaction', watch);
      if (undo) {
        undo.captureTimeout = timeout;
        undo.stopCapturing();
      }
      onEnd?.();
    },
  };
  return group;
}
