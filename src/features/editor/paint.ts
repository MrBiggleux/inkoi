import { Extension, type Editor, type RawCommands } from '@tiptap/core';
import Highlight from '@tiptap/extension-highlight';
import { Color } from '@tiptap/extension-text-style';
import type { Node as PMNode } from '@tiptap/pm/model';
import { Plugin, PluginKey, type Transaction } from '@tiptap/pm/state';
import { Decoration, DecorationSet } from '@tiptap/pm/view';
import { TEXT_COLORS, translucent } from '@/features/theme/contentColors';
import { EMOJI, gradientCss, readGradient, solidOfGradient } from '@/features/theme/gradients';
import { parseColor, safeColor } from '@/lib/color';
import type { UndoGroup } from './undoGroup';

/**
 * Couleurs et dégradés du contenu : texte, surlignage, fond d'un bloc.
 *
 * Un dégradé de texte ou de surlignage n'est **pas une marque nouvelle** mais un attribut `gradient`
 * de `textStyle` et de `highlight`, à côté de `color`, qui garde sa première couleur. Une marque
 * inconnue mettrait la page en lecture seule sur un appareil resté sur une version d'avant, ou y
 * effacerait le paragraphe (docs/ARCHITECTURE.md, « Contenu partagé ») ; un attribut inconnu est
 * ignoré, et le texte s'y affiche dans cette première couleur. Les exports font de même.
 *
 * Le fond d'un bloc tient dans l'attribut `background` qui existait : une teinte nommée (`green`),
 * une couleur libre (`#rrggbb`) ou un dégradé. Une version d'avant y voit une teinte qu'elle ne
 * connaît pas : elle l'affiche en gris et la garde.
 */

const DEFAULT_TEXT = new Set(TEXT_COLORS.map((c) => c.color));
const DEFAULT_HIGHLIGHT = new Set(TEXT_COLORS.map((c) => translucent(c.color)));

/** Fonctions de couleur CSS, sans parenthèse dedans : ni `url()`, ni `var()`, ni `;`. */
const COLOR_FUNCTION = /^(?:rgba?|hsla?|hwb|lab|lch|oklab|oklch|color)\([a-z0-9 .,%/+-]{1,80}\)$/i;
/** Mots CSS qui ne sont pas une couleur visible : collés, ils rendraient un texte invisible. */
const NOT_A_COLOR = /^(?:transparent|inherit|currentcolor|initial|unset|revert|none|auto)$/i;

/**
 * Couleur CSS lue dans une page ou collée : code hexadécimal ou `rgb()` normalisé, autre fonction de
 * couleur gardée telle quelle (Chrome recopie `oklch()` et `hsl()`), ou nom simple (`red`, que Word
 * écrit ainsi) ; `null` pour tout le reste.
 */
export function contentColor(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const text = value.trim();
  const known = safeColor(text);
  if (known) return known;
  if (COLOR_FUNCTION.test(text)) return text;
  return /^[a-z]{3,20}$/i.test(text) && !NOT_A_COLOR.test(text) ? text : null;
}

/** Couleur d'un texte : une couleur entièrement transparente n'en est pas une. */
function inkColor(value: unknown): string | null {
  const color = contentColor(value);
  if (!color || parseColor(color)?.a === 0 || /\/ *0(?:\.0+)?%? *\)$/.test(color)) return null;
  return color;
}

/** Repère des couleurs libres et des dégradés : `paint.css` les efface en contraste élevé. */
const FREE = { 'data-free': '' };

const gradientAttribute = (css: (value: string) => string) => ({
  default: null,
  parseHTML: (el: HTMLElement) => {
    const value = el.getAttribute('data-gradient');
    return readGradient(value) ? value : null;
  },
  renderHTML: ({ gradient }: Record<string, unknown>) =>
    readGradient(gradient)
      ? {
          ...FREE,
          'data-gradient': gradient,
          style: `--tone: ${solidOfGradient(readGradient(gradient)!)}; --paint: ${css(gradient as string)}`,
        }
      : {},
});

/** Couleur du texte et son dégradé ; choisir une couleur unie retire le dégradé. */
export const TextPaint = Color.extend({
  addGlobalAttributes() {
    return [
      {
        types: ['textStyle'],
        attributes: {
          color: {
            default: null,
            // Le code écrit dans la page, sinon la valeur lue par le navigateur ; un dégradé collé
            // sans couleur prend sa première.
            parseHTML: (el: HTMLElement) => {
              const style = el.getAttribute('style') ?? '';
              const gradient = readGradient(el.getAttribute('data-gradient'));
              return (
                inkColor(/(?:^|;)\s*color:\s*([^;]+)/i.exec(style)?.[1]) ??
                inkColor(el.style.color) ??
                (gradient && solidOfGradient(gradient))
              );
            },
            renderHTML: (attrs: Record<string, unknown>) => {
              const color = inkColor(attrs.color);
              if (!color) return {};
              return { ...(!DEFAULT_TEXT.has(color) && FREE), style: `color: ${color}` };
            },
          },
          gradient: gradientAttribute((value) => gradientCss(readGradient(value)!)),
        },
      },
    ];
  },
  addCommands(): Partial<RawCommands> {
    return {
      setColor:
        (color) =>
        ({ chain }) =>
          chain().setMark('textStyle', { color, gradient: null }).run(),
      unsetColor:
        () =>
        ({ chain }) =>
          chain()
            .setMark('textStyle', { color: null, gradient: null })
            .removeEmptyTextStyle()
            .run(),
    };
  },
});

/** Surlignage et son dégradé, translucide comme les teintes par défaut : le texte reste lisible. */
export const HighlightPaint = Highlight.extend({
  // Autour de la couleur du texte (`textStyle`, 101) : posé dedans, son fond couvrirait un texte en
  // dégradé, qui est lui-même un fond découpé par les lettres.
  priority: 102,
  addAttributes() {
    return {
      color: {
        default: null,
        parseHTML: (el: HTMLElement) =>
          contentColor(el.getAttribute('data-color')) ?? contentColor(el.style.backgroundColor),
        renderHTML: (attrs: Record<string, unknown>) => {
          const color = contentColor(attrs.color);
          if (!color) return {};
          return {
            ...(!DEFAULT_HIGHLIGHT.has(color) && FREE),
            'data-color': color,
            style: `background-color: ${color}; color: inherit`,
          };
        },
      },
      gradient: gradientAttribute((value) =>
        gradientCss(readGradient(value)!, (stop) => translucent(stop)),
      ),
    };
  },
  addCommands() {
    return {
      ...this.parent?.(),
      setHighlight:
        (attributes) =>
        ({ commands }) =>
          commands.setMark(this.name, { gradient: null, ...attributes }),
    };
  },
});

// --- Fond d'un bloc ------------------------------------------------------------------------------

/**
 * Opacité des fonds choisis librement : assez pour que la couleur se voie, assez peu pour que le
 * texte du thème se lise sur n'importe laquelle, en clair comme en sombre (4,5:1, `paint.test.ts`).
 */
export const BLOCK_TINT = 0.28;

/** Fond d'un bloc qui n'est pas une teinte nommée : variables lues par `paint.css` ; `null` sinon. */
export function blockPaint(value: unknown): Record<string, string> | null {
  const gradient = readGradient(value);
  const tint = (color: string) => translucent(color, BLOCK_TINT);
  if (gradient)
    return { '--tone': solidOfGradient(gradient), '--paint': gradientCss(gradient, tint) };
  if (typeof value === 'string' && /^#[0-9a-f]{6}$/.test(value))
    return { '--tone': value, '--paint': tint(value) };
  return null;
}

/** Attributs HTML du fond d'un bloc ; rien pour une valeur inconnue. */
export function blockBackgroundHtml(value: unknown, tones: readonly string[]) {
  if (typeof value !== 'string') return {};
  if (tones.includes(value)) return { 'data-bg': value };
  const paint = blockPaint(value);
  if (!paint) return {};
  const style = Object.entries(paint).map(([name, css]) => `${name}: ${css}`);
  return { ...FREE, 'data-bg': value, style: style.join('; ') };
}

// --- Emojis d'un texte en dégradé ------------------------------------------------------------------

/**
 * Un texte en dégradé est peint en transparent sur son fond ; un emoji y deviendrait une silhouette.
 * Chacun est donc marqué d'une décoration, qui lui rend ses couleurs (`paint.css`). Les positions
 * sont gardées par nœud, relatives à lui : une frappe ne relit que les blocs qu'elle change.
 */
const emojis = new WeakMap<PMNode, [number, number][]>();

function emojiRanges(parent: PMNode): [number, number][] {
  const known = emojis.get(parent);
  if (known) return known;
  const found: [number, number][] = [];
  parent.forEach((node, offset) => {
    if (node.isText) {
      if (!node.marks.some((mark) => mark.type.name === 'textStyle' && mark.attrs.gradient)) return;
      for (const match of node.text!.matchAll(EMOJI))
        found.push([offset + match.index, offset + match.index + match[0].length]);
    } else if (node.childCount) {
      for (const [from, to] of emojiRanges(node)) found.push([offset + 1 + from, offset + 1 + to]);
    }
  });
  emojis.set(parent, found);
  return found;
}

const emojiKey = new PluginKey<DecorationSet>('gradientEmoji');
const emojiSet = (doc: PMNode) => {
  const ranges = emojiRanges(doc);
  if (!ranges.length) return DecorationSet.empty;
  return DecorationSet.create(
    doc,
    ranges.map(([from, to]) => Decoration.inline(from, to, { class: 'gradient-emoji' })),
  );
};

export const GradientEmoji = Extension.create({
  name: 'gradientEmoji',
  addProseMirrorPlugins() {
    return [
      new Plugin<DecorationSet>({
        key: emojiKey,
        state: {
          init: (_, state) => emojiSet(state.doc),
          apply: (tr, value) => (tr.docChanged ? emojiSet(tr.doc) : value),
        },
        props: { decorations: (state) => emojiKey.getState(state) },
      }),
    ];
  },
});

// --- Poser une couleur ou un dégradé ----------------------------------------------------------------

export type PaintTarget = 'text' | 'highlight' | 'background';

/** Couleur ou dégradé que porte la sélection (texte, surlignage) ; `null` : aucun. */
export function textPaintOf(editor: Editor, target: 'text' | 'highlight'): string | null {
  const attrs = editor.getAttributes(target === 'text' ? 'textStyle' : 'highlight');
  return readGradient(attrs.gradient) ? attrs.gradient : contentColor(attrs.color);
}

export interface PaintOptions {
  /** Réglage en direct : un seul « Annuler », et le focus reste au sélecteur. */
  live?: UndoGroup;
  /**
   * Sans sélection, ce qui reçoit la couleur : tout le texte du bloc (panneau Format), ou la saisie
   * qui suit (barre du document, comme dans Word).
   */
  empty?: 'block' | 'caret';
}

/** Envoie la transaction d'un réglage : en direct, ou comme un geste qui rend le focus au texte. */
export function sendPaint(editor: Editor, tr: Transaction, live?: UndoGroup) {
  editor.view.dispatch(live ? live.tag(tr) : tr);
  if (!live) editor.view.focus();
}

/** Pose une couleur ou un dégradé sur le texte ou en surlignage ; `null` les retire. */
export function setTextPaint(
  editor: Editor,
  target: 'text' | 'highlight',
  value: string | null,
  { live, empty = 'block' }: PaintOptions = {},
) {
  if (!editor.isEditable) return;
  const { state } = editor;
  const { selection, tr } = state;
  const type = state.schema.marks[target === 'text' ? 'textStyle' : 'highlight'];
  const gradient = readGradient(value);
  // Ni couleur ni dégradé lisible : rien n'est enregistré.
  if (value !== null && !gradient && !contentColor(value)) return;
  const solid = gradient ? solidOfGradient(gradient) : value;
  // Couleur de repli d'un surlignage en dégradé : translucide, comme les surlignages par défaut.
  const color = gradient && target === 'highlight' ? translucent(solid!) : solid;
  const mark = value === null ? null : type.create({ color, gradient: gradient ? value : null });

  const { $from } = selection;
  const block = selection.empty && empty === 'block' && $from.parent.content.size > 0;
  if (selection.empty && !block) {
    if (mark) tr.addStoredMark(mark);
    else tr.removeStoredMark(type);
  } else {
    const ranges = block
      ? [{ from: $from.start(), to: $from.end() }]
      : selection.ranges.map((r) => ({ from: r.$from.pos, to: r.$to.pos }));
    for (const { from, to } of ranges)
      if (mark) tr.addMark(from, to, mark);
      else tr.removeMark(from, to, type);
  }
  sendPaint(editor, tr, live);
}
