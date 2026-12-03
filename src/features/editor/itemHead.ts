import { Extension } from '@tiptap/core';
import type { Node as PMNode } from '@tiptap/pm/model';
import { Plugin, PluginKey, TextSelection } from '@tiptap/pm/state';
import { Decoration, DecorationSet } from '@tiptap/pm/view';
import { CARD_TITLES } from '@/lib/tasks';
import { ITEM_TYPES } from './nesting';

/**
 * Première ligne d'un élément de liste. Le schéma la veut en paragraphe (`paragraph block*`) : un
 * lien affiché en aperçu dans une tâche laisse donc ce paragraphe, vide, au-dessus de sa carte.
 * Ce paragraphe reçoit `item-head-card`, que `editor.css` replie pour que la carte vienne à la
 * hauteur de la case ou de la puce ; la classe tombe dès que le curseur y entre, pour y écrire.
 * Le repli ne vaut qu'avec un pointeur fin : au doigt, la ligne reste visible pour être touchée.
 *
 * Le CSS seul ne sait pas dire « vide » : ProseMirror ajoute le même saut de fin après le bouton
 * d'une tâche, que la ligne ait du texte ou non.
 *
 * Astuce ProseMirror : le jeu de décorations suit les transactions (`map`) et seuls sont relus ce
 * que la frappe a changé et les éléments de liste qui la contiennent : jamais tout le document, ni
 * toute la liste (une page de tâches est souvent une seule liste de plusieurs milliers d'éléments).
 */

/** Nœuds visités par `heads` depuis le dernier relevé : lu par l'essai qui borne le travail d'une frappe. */
export const headsWork = { visited: 0 };

/**
 * Premières lignes à replier parmi les éléments de liste que `from`…`to` touche : ceux qui sont
 * dedans et ceux qui le contiennent (`nodesBetween` passe aussi par les parents de l'étendue).
 */
function heads(doc: PMNode, from: number, to: number): Decoration[] {
  const found: Decoration[] = [];
  doc.nodesBetween(from, to, (node, pos) => {
    headsWork.visited++;
    if (node.isTextblock || node.isAtom) return false;
    const first = node.firstChild;
    if (
      first &&
      ITEM_TYPES.has(node.type.name) &&
      node.childCount > 1 &&
      first.content.size === 0 &&
      node.child(1).type.name in CARD_TITLES
    )
      found.push(Decoration.node(pos + 1, pos + 1 + first.nodeSize, { class: 'item-head-card' }));
    return true;
  });
  return found;
}

const key = new PluginKey<DecorationSet>('itemHead');

export const ItemHead = Extension.create({
  name: 'itemHead',
  addProseMirrorPlugins() {
    return [
      new Plugin<DecorationSet>({
        key,
        state: {
          init: (_config, state) =>
            DecorationSet.create(state.doc, heads(state.doc, 0, state.doc.content.size)),
          apply(tr, set) {
            if (!tr.docChanged) return set;
            // Étendue changée, dans le nouveau document.
            let from = Infinity;
            let to = -Infinity;
            tr.mapping.maps.forEach((map, i) =>
              map.forEach((_oldStart, _oldEnd, start, end) => {
                const rest = tr.mapping.slice(i + 1);
                from = Math.min(from, rest.map(start, -1));
                to = Math.max(to, rest.map(end, 1));
              }),
            );
            const mapped = set.map(tr.mapping, tr.doc);
            if (from > to) return mapped;
            // À retirer avant de relire : les décorations de l'étendue, et celles des éléments de
            // liste qui la contiennent (leur première ligne peut être hors de l'étendue : une
            // carte ajoutée ou retirée sous elle la replie ou la rouvre).
            const stale = new Set(mapped.find(from, to));
            for (const $pos of [tr.doc.resolve(from), tr.doc.resolve(to)])
              for (let depth = $pos.depth; depth > 0; depth--) {
                const node = $pos.node(depth);
                const first = node.firstChild;
                if (!first || !ITEM_TYPES.has(node.type.name)) continue;
                const start = $pos.start(depth);
                for (const decoration of mapped.find(start, start + first.nodeSize))
                  stale.add(decoration);
              }
            return mapped.remove([...stale]).add(tr.doc, heads(tr.doc, from, to));
          },
        },
        props: {
          decorations(state) {
            const set = key.getState(state);
            const { selection } = state;
            if (!set || !(selection instanceof TextSelection)) return set;
            // La ligne du curseur reste ouverte.
            const { $from } = selection;
            return $from.depth > 1 && !$from.parent.content.size
              ? set.remove(set.find($from.before(), $from.after()))
              : set;
          },
        },
      }),
    ];
  },
});

/**
 * Texte qui nomme un élément de liste : son texte, sinon le titre (ou l'adresse) de sa première
 * carte. Sert au libellé de la case d'une tâche, qui serait « Tâche vide » au-dessus d'une carte.
 */
export function itemLabel(item: PMNode): string {
  if (item.textContent) return item.textContent;
  for (let i = 0; i < item.childCount; i++) {
    const child = item.child(i);
    for (const attr of CARD_TITLES[child.type.name] ?? []) {
      const value = child.attrs[attr];
      if (typeof value === 'string' && value.trim()) return value.trim();
    }
  }
  return '';
}
