import { Extension } from '@tiptap/core';
import type { Node as PMNode } from '@tiptap/pm/model';
import { Plugin, PluginKey, type EditorState, type Transaction } from '@tiptap/pm/state';
import { Decoration, DecorationSet } from '@tiptap/pm/view';
import { blockText } from '@/features/editor/spellcheck';
import type { ReviewProposal, ReviewSegment } from './review';

/**
 * Propositions de « Relire et corriger » (#103) dans l'éditeur : extrait barré et remplacement
 * proposé à côté, en décorations (rien n'est écrit tant qu'on n'accepte pas). Elles suivent le
 * texte quand on écrit ailleurs ; une proposition dont l'extrait a été modifié disparaît.
 */

export interface ReviewState {
  proposals: ReviewProposal[];
  /** Proposition mise en avant (celle du panneau). */
  active: string | null;
  /** Blocs envoyés, suivis jusqu'aux réponses : position actuelle et texte au départ. */
  anchors: ReviewSegment[];
}

export type ReviewMeta =
  | { type: 'start'; anchors: ReviewSegment[] }
  | { type: 'add'; proposals: ReviewProposal[] }
  | { type: 'remove'; ids: string[] }
  | { type: 'active'; id: string | null }
  | { type: 'clear' };

export const reviewKey = new PluginKey<ReviewState>('aiReview');

const EMPTY: ReviewState = { proposals: [], active: null, anchors: [] };

export const reviewState = (state: EditorState): ReviewState => reviewKey.getState(state) ?? EMPTY;

/** Proposition encore valable dans `doc` : son extrait est intact à sa place. */
const intact = (doc: PMNode, p: ReviewProposal) =>
  p.from < p.to && p.to <= doc.content.size && doc.textBetween(p.from, p.to) === p.original;

function mapState(state: ReviewState, tr: Transaction): ReviewState {
  const proposals = state.proposals
    .map((p) => ({ ...p, from: tr.mapping.map(p.from, 1), to: tr.mapping.map(p.to, -1) }))
    .filter((p) => intact(tr.doc, p));
  const anchors = state.anchors.map((a) => ({ ...a, from: tr.mapping.map(a.from, -1) }));
  const active = proposals.some((p) => p.id === state.active) ? state.active : null;
  return { proposals, anchors, active };
}

/** Blocs envoyés dont le texte n'a pas bougé depuis l'envoi (les autres sont ignorés). */
export function currentAnchors(state: EditorState): ReviewSegment[] {
  const { doc } = state;
  return reviewState(state).anchors.filter((a) => {
    if (a.from <= 0 || a.from > doc.content.size) return false;
    const $pos = doc.resolve(a.from);
    // Toujours le début du même bloc, avec le même texte (code en ligne masqué compris).
    return $pos.parent.isTextblock && $pos.start() === a.from && blockText($pos.parent) === a.text;
  });
}

function decorations(state: ReviewState, doc: PMNode) {
  const list: Decoration[] = [];
  for (const p of state.proposals) {
    const active = p.id === state.active ? ' active' : '';
    list.push(
      Decoration.inline(p.from, p.to, { class: `review-old${active}`, 'data-review': p.id }),
    );
    if (p.replacement)
      list.push(
        Decoration.widget(
          p.to,
          () => {
            const span = document.createElement('span');
            span.className = `review-new${active}`;
            span.dataset.review = p.id;
            span.textContent = p.replacement;
            return span;
          },
          { side: 1, key: `${p.id}${active}`, ignoreSelection: true },
        ),
      );
  }
  return DecorationSet.create(doc, list);
}

export const AiReview = Extension.create({
  name: 'aiReview',
  addProseMirrorPlugins() {
    return [
      new Plugin<ReviewState>({
        key: reviewKey,
        state: {
          init: () => EMPTY,
          apply(tr, value) {
            let state = tr.docChanged ? mapState(value, tr) : value;
            const meta = tr.getMeta(reviewKey) as ReviewMeta | undefined;
            if (!meta) return state;
            switch (meta.type) {
              case 'start':
                return { proposals: [], active: null, anchors: meta.anchors };
              case 'add': {
                const taken = (p: ReviewProposal) =>
                  state.proposals.some((q) => p.from < q.to && p.to > q.from);
                const added = meta.proposals.filter((p) => intact(tr.doc, p) && !taken(p));
                const proposals = [...state.proposals, ...added].sort((a, b) => a.from - b.from);
                state = { ...state, proposals, active: state.active ?? proposals[0]?.id ?? null };
                return state;
              }
              case 'remove': {
                const proposals = state.proposals.filter((p) => !meta.ids.includes(p.id));
                const index = state.proposals.findIndex((p) => p.id === state.active);
                const active = meta.ids.includes(state.active ?? '')
                  ? (proposals[Math.min(index, proposals.length - 1)]?.id ?? null)
                  : state.active;
                return { ...state, proposals, active };
              }
              case 'active':
                return { ...state, active: meta.id };
              case 'clear':
                return EMPTY;
            }
          },
        },
        props: {
          decorations(state) {
            const value = reviewState(state);
            return value.proposals.length ? decorations(value, state.doc) : DecorationSet.empty;
          },
          handleClick(view, _pos, event) {
            // Un clic sur une proposition l'amène dans le panneau.
            const id = (event.target as HTMLElement).closest<HTMLElement>('[data-review]')?.dataset
              .review;
            if (!id) return false;
            view.dispatch(view.state.tr.setMeta(reviewKey, { type: 'active', id }));
            return false;
          },
        },
      }),
    ];
  },
});
