import { Extension } from '@tiptap/core';
import { Plugin, PluginKey } from '@tiptap/pm/state';
import { Decoration, DecorationSet } from '@tiptap/pm/view';

const key = new PluginKey<DecorationSet>('searchFlash');

/**
 * Bloc ouvert depuis la recherche (#5) : une décoration `search-flash` posée sur le bloc,
 * retirée après l'animation. Une décoration plutôt qu'une classe ajoutée à la main : ProseMirror
 * redessine ses nœuds et effacerait la classe.
 */
export const SearchFlash = Extension.create({
  name: 'searchFlash',
  addProseMirrorPlugins() {
    return [
      new Plugin<DecorationSet>({
        key,
        state: {
          init: () => DecorationSet.empty,
          apply(tr, set) {
            const meta = tr.getMeta(key) as { from: number; to: number } | null | undefined;
            if (meta === null) return DecorationSet.empty;
            if (meta)
              return DecorationSet.create(tr.doc, [
                Decoration.node(meta.from, meta.to, { class: 'search-flash' }),
              ]);
            return set.map(tr.mapping, tr.doc);
          },
        },
        props: { decorations: (state) => key.getState(state) },
      }),
    ];
  },
});

/** Met en valeur le bloc `[from, to)` pendant `duration` ms. */
export function flashBlock(
  view: {
    state: { tr: import('@tiptap/pm/state').Transaction };
    dispatch: (tr: import('@tiptap/pm/state').Transaction) => void;
    isDestroyed?: boolean;
  },
  from: number,
  to: number,
  duration = 1600,
): number {
  view.dispatch(view.state.tr.setMeta(key, { from, to }));
  return window.setTimeout(() => {
    if (!view.isDestroyed) view.dispatch(view.state.tr.setMeta(key, null));
  }, duration);
}
