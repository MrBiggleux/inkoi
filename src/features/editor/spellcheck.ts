import { Extension } from '@tiptap/core';
import type { Node as PMNode } from '@tiptap/pm/model';
import { Plugin, PluginKey, TextSelection, type EditorState } from '@tiptap/pm/state';
import { Decoration, DecorationSet, type EditorView } from '@tiptap/pm/view';
import { isMenuKey, useMenu, type MenuItem } from '@/bestiaire/contextMenu';
import { definitionAvailable, defineRange } from '@/features/ai/define';
import { t } from '@/i18n';
import { matchesShortcut } from '@/lib/shortcuts';
import { spellChecker, spellTokens, type SpellToken } from '@/lib/spell';
import { spellLanguages, useSpell } from '@/store/spell';

/**
 * Orthographe dans l'éditeur (#103) : Hunspell dans un Web Worker (`lib/spell`, repris de
 * Gitsune), sans IA ni service en ligne. Les mots inconnus sont soulignés par des décorations :
 * rien n'est écrit dans le document. La vérification part après une courte pause de frappe.
 *
 * Coût : chaque bloc garde ses mots en cache tant qu'il ne change pas (les nœuds ProseMirror sont
 * immuables : un bloc intact garde le même objet), et le worker garde la réponse de chaque mot.
 * Une pause ne fait donc que découper les blocs modifiés et vérifier les mots jamais vus.
 */

export const spellKey = new PluginKey<DecorationSet>('spellcheck');

/** Pause de frappe avant la vérification. */
const DELAY = 300;
/** Classe des mots soulignés, lue aussi par le menu contextuel. */
export const SPELL_CLASS = 'spell-error';

/** Mots d'un bloc de texte, avec leur position dans le bloc (début du contenu à 0). */
const blockWords = new WeakMap<PMNode, SpellToken[]>();

/**
 * Texte d'un bloc où chaque position garde sa place : le code en ligne et les nœuds (mention,
 * formule, date…) deviennent des espaces, ils ne sont jamais vérifiés.
 */
export function blockText(block: PMNode): string {
  let text = '';
  block.forEach((child) => {
    if (child.isText && !child.marks.some((m) => m.type.spec.code || m.type.name === 'code'))
      text += child.text ?? '';
    else text += ' '.repeat(child.nodeSize);
  });
  return text;
}

function wordsOf(block: PMNode): SpellToken[] {
  let words = blockWords.get(block);
  if (!words) {
    words = spellTokens(blockText(block));
    blockWords.set(block, words);
  }
  return words;
}

/** Mots de tout le document avec leur position absolue ; blocs de code exclus. */
export function documentWords(doc: PMNode): { word: string; from: number; to: number }[] {
  const out: { word: string; from: number; to: number }[] = [];
  doc.descendants((node, pos) => {
    if (!node.isTextblock) return true;
    if (node.type.spec.code) return false;
    const start = pos + 1;
    for (const t of wordsOf(node))
      out.push({ word: t.word, from: start + t.start, to: start + t.end });
    return false;
  });
  return out;
}

/** Mot souligné à une position (curseur dedans ou à sa fin), ou `null`. */
export function misspellingAt(state: EditorState, pos: number) {
  const set = spellKey.getState(state);
  const found = set?.find(pos, pos, (spec) => spec.word !== undefined)[0];
  return found ? { from: found.from, to: found.to, word: found.spec.word as string } : null;
}

/** Prochain mot souligné après `pos` (en recommençant au début), ou `null`. */
export function nextMisspelling(state: EditorState, pos: number) {
  const all = spellKey.getState(state)?.find() ?? [];
  if (!all.length) return null;
  const next = all.find((d) => d.from > pos) ?? all[0];
  return { from: next.from, to: next.to, word: next.spec.word as string };
}

/** Entrées du menu d'un mot souligné : suggestions, Ignorer, Ajouter au dictionnaire. */
async function spellMenuItems(
  view: EditorView,
  found: { from: number; to: number; word: string },
): Promise<MenuItem[]> {
  const spell = useSpell.getState();
  const suggestions = await spellChecker.suggest(spellLanguages(spell.languages), found.word);
  const replace = (by: string) => {
    // Le mot a pu bouger : il est relu à sa place actuelle avant d'être remplacé.
    const current = misspellingAt(view.state, found.from + 1);
    if (!current || current.word !== found.word) return;
    view.dispatch(view.state.tr.insertText(by, current.from, current.to).scrollIntoView());
    view.focus();
  };
  return [
    `#${found.word}`,
    ...(suggestions.length
      ? suggestions.map((s) => ({ label: s, onClick: () => replace(s) }))
      : [{ label: t('editor.spell.noSuggestions'), disabled: true }]),
    '-',
    // Définition par l'IA (si elle est configurée) : le mot et sa phrase seulement.
    definitionAvailable() && {
      label: t('ai.define.menu'),
      onClick: () => void defineRange(view, found.from, found.to),
    },
    { label: t('editor.spell.ignore'), onClick: () => useSpell.getState().ignore(found.word) },
    {
      label: t('editor.spell.addToDictionary'),
      onClick: () => void useSpell.getState().addWord(found.word),
    },
  ];
}

/** Ouvre le menu d'un mot souligné, à la souris (`at`) ou au clavier (sous le mot). */
async function openSpellMenu(
  view: EditorView,
  found: { from: number; to: number; word: string },
  at?: { x: number; y: number },
) {
  const items = await spellMenuItems(view, found);
  const coords = view.coordsAtPos(found.from);
  useMenu.getState().show({
    x: at?.x ?? coords.left,
    y: at?.y ?? coords.bottom + 4,
    items,
    focusFirst: !at,
    returnFocus: view.dom as HTMLElement,
  });
}

class SpellView {
  private timer: ReturnType<typeof setTimeout> | null = null;
  private run = 0;
  private unsubscribe: () => void;

  constructor(private view: EditorView) {
    if (!useSpell.getState().loaded) void useSpell.getState().load();
    // Réglage changé (langues, mot ajouté, ignoré) : tout est relu.
    this.unsubscribe = useSpell.subscribe((state, previous) => {
      if (
        state.enabled !== previous.enabled ||
        state.languages !== previous.languages ||
        state.words !== previous.words ||
        state.ignored !== previous.ignored ||
        state.loaded !== previous.loaded
      )
        this.schedule(0);
    });
    this.schedule(0);
  }

  update(view: EditorView, previous: EditorState) {
    this.view = view;
    if (view.state.doc !== previous.doc) this.schedule(DELAY);
  }

  destroy() {
    this.unsubscribe();
    if (this.timer) clearTimeout(this.timer);
    this.run++;
  }

  private schedule(delay: number) {
    if (this.timer) clearTimeout(this.timer);
    this.timer = setTimeout(() => void this.check(), delay);
  }

  private async check() {
    this.timer = null;
    const run = ++this.run;
    const { view } = this;
    const spell = useSpell.getState();
    if (!spell.loaded) return;
    const doc = view.state.doc;
    if (!spell.enabled || !view.editable) {
      if (spellKey.getState(view.state)?.find().length)
        view.dispatch(view.state.tr.setMeta(spellKey, DecorationSet.empty));
      return;
    }
    const words = documentWords(doc);
    if (!words.length) return;
    const wrong = await spellChecker.check(
      spellLanguages(spell.languages),
      words.map((w) => w.word),
    );
    // Document modifié ou vue détruite entre-temps : la prochaine pause s'en charge.
    if (run !== this.run || view.isDestroyed || view.state.doc !== doc) return;
    const own = new Set(spell.words.map((w) => w.toLowerCase()));
    const decorations = words
      .filter(
        (w) => wrong.has(w.word) && !spell.ignored.has(w.word) && !own.has(w.word.toLowerCase()),
      )
      .map((w) => Decoration.inline(w.from, w.to, { class: SPELL_CLASS }, { word: w.word }));
    view.dispatch(
      view.state.tr
        .setMeta(spellKey, DecorationSet.create(doc, decorations))
        .setMeta('addToHistory', false),
    );
  }
}

/**
 * Extension TipTap : soulignement des fautes. Le menu des suggestions (clic droit, touche Menu ou
 * Maj+F10 sur un mot souligné, F7 pour aller au suivant) est dans `SpellMenu.tsx`.
 */
export const Spellcheck = Extension.create({
  name: 'spellcheck',
  addProseMirrorPlugins() {
    return [
      new Plugin<DecorationSet>({
        key: spellKey,
        state: {
          init: () => DecorationSet.empty,
          apply(tr, set) {
            const next = tr.getMeta(spellKey) as DecorationSet | undefined;
            if (next) return next;
            // Entre deux vérifications, les soulignés suivent le texte ; un mot touché les perd.
            if (!tr.docChanged) return set;
            let mapped = set.map(tr.mapping, tr.doc);
            tr.mapping.maps.forEach((map, i) =>
              map.forEach((_from, _to, newFrom, newTo) => {
                const later = tr.mapping.slice(i + 1);
                const from = later.map(newFrom, -1);
                const to = later.map(newTo, 1);
                mapped = mapped.remove(mapped.find(Math.max(0, from - 1), to + 1));
              }),
            );
            return mapped;
          },
        },
        view: (view) => new SpellView(view),
        props: {
          decorations: (state) => spellKey.getState(state),
          handleDOMEvents: {
            contextmenu(view, event) {
              const target = (event.target as HTMLElement).closest(`.${SPELL_CLASS}`);
              if (!target) return false;
              const found = misspellingAt(view.state, view.posAtDOM(target, 0) + 1);
              if (!found) return false;
              event.preventDefault();
              void openSpellMenu(view, found, { x: event.clientX, y: event.clientY });
              return true;
            },
          },
          handleKeyDown(view, event) {
            const { from } = view.state.selection;
            // F7 : faute suivante, sélectionnée, avec ses suggestions (comme les traitements de texte).
            if (event.key === 'F7' && !event.ctrlKey && !event.metaKey && !event.altKey) {
              const next = nextMisspelling(view.state, from);
              if (!next) return false;
              view.dispatch(
                view.state.tr
                  .setSelection(TextSelection.create(view.state.doc, next.from, next.to))
                  .scrollIntoView(),
              );
              void openSpellMenu(view, next);
              return true;
            }
            // Définir le mot au curseur ou la sélection (IA), raccourci nommé `define`.
            if (matchesShortcut(event, 'define')) {
              const { from: a, to: b } = view.state.selection;
              if (!defineRange(view, a, b, true)) return false;
              event.preventDefault();
              return true;
            }
            // Touche Menu ou Maj+F10 sur un mot souligné : ses suggestions.
            if (isMenuKey(event)) {
              const found = misspellingAt(view.state, from);
              if (!found) return false;
              event.preventDefault();
              void openSpellMenu(view, found);
              return true;
            }
            return false;
          },
        },
      }),
    ];
  },
});
