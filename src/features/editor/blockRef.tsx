import { Extension, mergeAttributes, Node } from '@tiptap/core';
import type { Slice } from '@tiptap/pm/model';
import { Plugin, PluginKey } from '@tiptap/pm/state';
import { ReactNodeViewRenderer } from '@tiptap/react';
import { BlockRefView } from './BlockRefView';
import { CITABLE } from './blockRefs';

/** Mode d'affichage d'une référence : extrait cité, ou bloc entier tenu à jour (« synchronisé »). */
export type BlockRefMode = 'quote' | 'synced';

const sliceCarriesId = (slice: Slice | undefined) => {
  let found = false;
  slice?.content.descendants((node) => {
    if (node.attrs.blockId) found = true;
    return !found;
  });
  return found;
};

/**
 * Identifiant stable des blocs citables (`blockId`, #21), posé à la première citation. Il ne suit
 * pas un bloc coupé en deux (Entrée), et un bloc copié ou dupliqué perd le sien : la citation
 * reste attachée à l'original. L'original est celui qui était déjà dans le document (position
 * suivie à travers les transactions) ; deux copies collées d'un autre document gardent la première.
 */
export const BlockIds = Extension.create({
  name: 'blockIds',
  addGlobalAttributes() {
    return [
      {
        types: [...CITABLE],
        attributes: {
          blockId: {
            default: null,
            keepOnSplit: false,
            parseHTML: (el) => el.getAttribute('data-block-id'),
            renderHTML: (a) => (a.blockId ? { 'data-block-id': a.blockId } : {}),
          },
        },
      },
    ];
  },
  addProseMirrorPlugins() {
    return [
      new Plugin({
        key: new PluginKey('blockIds'),
        appendTransaction(transactions, oldState, state) {
          // Rien à vérifier si aucun contenu inséré ne porte d'identifiant (la frappe, surtout).
          const inserted = transactions.some((tr) =>
            tr.steps.some((step) => sliceCarriesId((step as { slice?: Slice }).slice)),
          );
          if (!inserted) return null;
          // Où se trouve maintenant chaque identifiant déjà présent avant ces transactions.
          const original = new Map<string, number>();
          oldState.doc.descendants((node, pos) => {
            if (typeof node.attrs.blockId === 'string') {
              let mapped: number | null = pos;
              for (const tr of transactions) {
                const result = tr.mapping.mapResult(mapped);
                mapped = result.deleted ? null : result.pos;
                if (mapped === null) break;
              }
              if (mapped !== null) original.set(node.attrs.blockId, mapped);
            }
          });
          // Positions de chaque identifiant, dans l'ordre du document.
          const places = new Map<string, number[]>();
          state.doc.descendants((node, pos) => {
            const id = node.attrs.blockId;
            if (typeof id === 'string') places.set(id, [...(places.get(id) ?? []), pos]);
          });
          // L'original garde l'identifiant s'il est encore là ; sinon, le premier exemplaire.
          const clear: number[] = [];
          for (const [id, positions] of places) {
            if (positions.length < 2) continue;
            const kept = positions.includes(original.get(id) ?? -1)
              ? original.get(id)
              : positions[0];
            clear.push(...positions.filter((pos) => pos !== kept));
          }
          if (!clear.length) return null;
          const tr = state.tr;
          for (const pos of clear) tr.setNodeAttribute(pos, 'blockId', null);
          return tr.setMeta('addToHistory', false);
        },
      }),
    ];
  },
});

/**
 * Citation d'un bloc d'une autre page (#21) : `pageId` + `blockId` du bloc cité, `mode` `quote`
 * (extrait en citation, avec sa source) ou `synced` (le bloc entier, tenu à jour). Le contenu
 * n'est jamais copié : il est relu dans la page source, et la page citée apparaît dans ses
 * rétroliens (table `links` du cœur).
 */
export const BlockRef = Node.create({
  name: 'blockRef',
  group: 'block',
  atom: true,
  draggable: true,

  addAttributes() {
    return {
      pageId: { default: null },
      blockId: { default: null },
      mode: { default: 'quote' },
    };
  },

  parseHTML() {
    return [
      {
        tag: 'div[data-type="block-ref"]',
        getAttrs: (el) => ({
          pageId: el.getAttribute('data-page'),
          blockId: el.getAttribute('data-block'),
          mode: el.getAttribute('data-mode') === 'synced' ? 'synced' : 'quote',
        }),
      },
    ];
  },

  renderHTML({ node, HTMLAttributes }) {
    return [
      'div',
      mergeAttributes(HTMLAttributes, {
        'data-type': 'block-ref',
        'data-page': node.attrs.pageId,
        'data-block': node.attrs.blockId,
        'data-mode': node.attrs.mode,
      }),
    ];
  },

  addNodeView() {
    return ReactNodeViewRenderer(BlockRefView, {
      // Le choix de la page et du bloc garde ses clics et sa frappe ; le bloc se glisse par sa poignée.
      stopEvent: ({ event }) => !(event.type.startsWith('drag') || event.type === 'drop'),
    });
  },
});

export const blockRefExtensions = [BlockIds, BlockRef];
