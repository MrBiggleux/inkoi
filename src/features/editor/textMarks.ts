import {
  Extension,
  isMarkActive,
  Mark,
  mergeAttributes,
  type Editor,
  type MarkConfig,
} from '@tiptap/core';
import { Plugin, type EditorState, type Transaction } from '@tiptap/pm/state';

/**
 * Exposant et indice (comme dans Word), et « Effacer la mise en forme ».
 *
 * Les marques gardent les noms `superscript` et `subscript` : ce sont ceux de TipTap, que le livre
 * (`crates/inkoi-book/src/convert.rs`) lit déjà. Poser l'exposant retire l'indice, et inversement,
 * mais **par les commandes, pas par le schéma** : deux appareils qui posent l'un et l'autre sur le
 * même texte donnent, après la fusion Yjs, un texte qui porte les deux. Un `excludes` croisé
 * rendrait ce document invalide (lecture seule sur les deux appareils, pour de bon) ; ici il
 * s'ouvre, les deux boutons sont enfoncés, et un clic sur l'un ou l'autre n'en laisse qu'un. Les
 * exports écrivent alors l'exposant seul (`scriptOf`, `features/export/prosemirror.ts`).
 *
 * Raccourcis : ⌘/Ctrl + Maj + A et ⌘/Ctrl + Maj + N (`src/lib/shortcuts.ts` dit pourquoi).
 */

declare module '@tiptap/core' {
  interface Commands<ReturnType> {
    superscript: {
      toggleSuperscript: () => ReturnType;
    };
    subscript: {
      toggleSubscript: () => ReturnType;
    };
    clearFormatting: {
      /** Retire les marques de caractère de la sélection ; le lien reste (comme Word). */
      clearFormatting: () => ReturnType;
    };
  }
}

/**
 * Bascule de l'exposant ou de l'indice : déjà posé, il part (l'autre reste, s'il y était : un clic
 * répare un texte qui portait les deux) ; sinon il est posé et l'autre retiré.
 *
 * Au curseur (sélection vide), ce sont les marques de la saisie suivante : calculées ici en une
 * fois. `setMark` puis `unsetMark` les enchaîneraient sur des marques déjà vidées par le second.
 */
function toggleScript(
  { state, tr, dispatch, commands }: ScriptProps,
  name: 'superscript' | 'subscript',
  other: 'superscript' | 'subscript',
): boolean {
  const type = state.schema.marks[name];
  const otherType = state.schema.marks[other];
  if (state.selection.empty) {
    const current = tr.storedMarks ?? state.storedMarks ?? state.selection.$from.marks();
    const next = type.isInSet(current)
      ? type.removeFromSet(current)
      : otherType.removeFromSet(type.create().addToSet(current));
    if (dispatch) tr.setStoredMarks(next);
    return true;
  }
  if (isMarkActive(state, name)) return commands.unsetMark(name);
  return commands.setMark(name) && commands.unsetMark(other);
}

interface ScriptProps {
  state: EditorState;
  tr: Transaction;
  dispatch: unknown;
  commands: { setMark(name: string): boolean; unsetMark(name: string): boolean };
}

/**
 * Forme Markdown d'une marque sans syntaxe à elle : la balise HTML (`<sup>2</sup>`), comme le
 * souligné de TipTap (`<u>`). Lue dans les deux sens : actions de l'IA sur la sélection (`aiText.ts`),
 * collage et « Interpréter le Markdown » ; le contenu de la balise est relu en Markdown, donc
 * `<sup>**2**</sup>` (ce qu'écrit l'export) garde son gras.
 */
function htmlTagMarkdown(
  name: 'superscript' | 'subscript',
  tag: 'sup' | 'sub',
): Pick<MarkConfig, 'parseMarkdown' | 'renderMarkdown' | 'markdownTokenizer'> {
  const open = `<${tag}>`;
  const close = new RegExp(`\\\\[\\s\\S]|\`+|<\\/${tag}>`, 'gi');
  return {
    parseMarkdown(token, helpers) {
      return helpers.applyMark(name, helpers.parseInline(token.tokens ?? []));
    },
    renderMarkdown(node, helpers) {
      return `${open}${helpers.renderChildren(node)}</${tag}>`;
    },
    markdownTokenizer: {
      name,
      level: 'inline',
      start: (src) => src.toLowerCase().indexOf(open),
      tokenize(src, _tokens, lexer) {
        if (!src.toLowerCase().startsWith(open)) return undefined;
        close.lastIndex = open.length;
        for (let match = close.exec(src); match; match = close.exec(src)) {
          if (match[0].startsWith('`')) {
            // Code dans la balise : sa fin n'est pas cherchée dedans.
            const code = /^(`+)([^`]|[^`][\s\S]*?[^`])\1(?!`)/.exec(src.slice(match.index));
            if (code) close.lastIndex = match.index + code[0].length;
          } else if (!match[0].startsWith('\\')) {
            const text = src.slice(open.length, match.index);
            if (!text) return undefined;
            return {
              type: name,
              raw: src.slice(0, close.lastIndex),
              text,
              tokens: lexer.inlineTokens(text),
            };
          }
        }
        return undefined;
      },
    },
  };
}

type Script = 'sup' | 'sub';

/** Exposant ou indice que porte un élément (balise ou style), sinon `null`. */
function scriptOfElement(el: Element): Script | null {
  // Appel d'une note : un nœud à part, pas un exposant.
  if (el.hasAttribute('data-footnote')) return null;
  const tag = el.tagName.toLowerCase();
  if (tag === 'sup' || tag === 'sub') return tag;
  const align = (el as HTMLElement).style?.verticalAlign;
  return align === 'super' ? 'sup' : align === 'sub' ? 'sub' : null;
}

/**
 * HTML collé où un exposant et un indice s'emboîtent (`<sup>a<sub>i</sub>b</sup>`) : chaque texte
 * prend le plus intérieur des deux, comme à l'import du cœur (`add_mark`). Sans cela, le texte
 * porterait les deux marques, et les exports, qui n'en écrivent qu'une, perdraient l'indice sans
 * le dire. Le HTML sans emboîtement est rendu tel quel. Un texte qui porte les deux ne vient plus
 * que de deux appareils (fusion Yjs) : il reste valide, et un clic le répare.
 */
export function normalizeScripts(html: string): string {
  if (!/<su[pb][\s>]|vertical-align/i.test(html)) return html;
  const doc = new DOMParser().parseFromString(html, 'text/html');
  const nested = [...doc.body.querySelectorAll('*')].some((el) => {
    const own = scriptOfElement(el);
    if (!own) return false;
    for (let up = el.parentElement; up && up !== doc.body; up = up.parentElement)
      if (scriptOfElement(up)) return true;
    return false;
  });
  if (!nested) return html;
  // Chaque texte prend le script de son ancêtre le plus proche, posé sur lui seul ; les balises
  // et les styles d'origine sont retirés.
  const walker = doc.createTreeWalker(doc.body, NodeFilter.SHOW_TEXT);
  const texts: [Text, Script][] = [];
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    for (let up = node.parentElement; up && up !== doc.body; up = up.parentElement) {
      const script = scriptOfElement(up);
      if (script) {
        texts.push([node as Text, script]);
        break;
      }
    }
  }
  for (const [node, script] of texts) {
    const wrapper = doc.createElement(script);
    node.replaceWith(wrapper);
    wrapper.append(node);
  }
  for (const el of [...doc.body.querySelectorAll('*')]) {
    if (texts.some(([node]) => node.parentElement === el)) continue;
    if (el.tagName === 'SUP' || el.tagName === 'SUB') {
      if (el.hasAttribute('data-footnote')) continue;
      el.replaceWith(...el.childNodes);
    } else if ((el as HTMLElement).style?.verticalAlign) {
      (el as HTMLElement).style.removeProperty('vertical-align');
      // Style vide : retiré, sans quoi un `<span style="">` deviendrait une couleur vide.
      if (!el.getAttribute('style')?.trim()) el.removeAttribute('style');
    }
  }
  return doc.body.innerHTML;
}

/** `<sup>` d'une note de bas de page : c'est un nœud à part (`footnotes.ts`), pas un exposant. */
const notFootnote = (node: HTMLElement) => (node.hasAttribute('data-footnote') ? false : null);

export const Superscript = Mark.create({
  name: 'superscript',
  // Marque la plus extérieure (avant le lien, priorité 1000) : le Markdown s'écrit
  // `<sub>**2**</sub>`, que CommonMark relit ; `H**<sub>2</sub>**O` n'est pas du gras pour lui.
  priority: 1001,
  ...htmlTagMarkdown('superscript', 'sup'),
  parseHTML() {
    return [
      { tag: 'sup', getAttrs: notFootnote },
      // Collage depuis Word, LibreOffice ou une page web : décalage écrit en style.
      { style: 'vertical-align', getAttrs: (value) => (value === 'super' ? null : false) },
    ];
  },
  renderHTML({ HTMLAttributes }) {
    return ['sup', mergeAttributes(HTMLAttributes), 0];
  },
  addProseMirrorPlugins() {
    return [new Plugin({ props: { transformPastedHTML: normalizeScripts } })];
  },
  addCommands() {
    return {
      toggleSuperscript: () => (props) => toggleScript(props, 'superscript', 'subscript'),
    };
  },
  addKeyboardShortcuts() {
    return { 'Mod-Shift-a': () => this.editor.commands.toggleSuperscript() };
  },
});

export const Subscript = Mark.create({
  name: 'subscript',
  // Marque la plus extérieure (avant le lien, priorité 1000) : le Markdown s'écrit
  // `<sub>**2**</sub>`, que CommonMark relit ; `H**<sub>2</sub>**O` n'est pas du gras pour lui.
  priority: 1001,
  ...htmlTagMarkdown('subscript', 'sub'),
  parseHTML() {
    return [
      { tag: 'sub' },
      { style: 'vertical-align', getAttrs: (value) => (value === 'sub' ? null : false) },
    ];
  },
  renderHTML({ HTMLAttributes }) {
    return ['sub', mergeAttributes(HTMLAttributes), 0];
  },
  addCommands() {
    return {
      toggleSubscript: () => (props) => toggleScript(props, 'subscript', 'superscript'),
    };
  },
  addKeyboardShortcuts() {
    return { 'Mod-Shift-n': () => this.editor.commands.toggleSubscript() };
  },
});

/**
 * Marques de caractère qu'efface « Effacer la mise en forme ». Pas le lien (Word le garde aussi :
 * c'est un contenu, pas une apparence), ni les marques qui portent un sens (équation, terme de
 * l'index, calcul) : elles se retirent par leur propre commande.
 */
export const CHARACTER_MARKS = [
  'bold',
  'italic',
  'underline',
  'strike',
  'superscript',
  'subscript',
  'code',
  'highlight',
  // Couleur du texte.
  'textStyle',
] as const;

export const ClearFormatting = Extension.create({
  name: 'clearFormatting',
  addCommands() {
    return {
      clearFormatting:
        () =>
        ({ tr, state, dispatch }) => {
          const { empty, ranges } = state.selection;
          const types = CHARACTER_MARKS.map((name) => state.schema.marks[name]).filter(Boolean);
          if (!dispatch) return true;
          // Curseur sans sélection : la saisie qui suit repart sans mise en forme (sauf le lien).
          if (empty) {
            const kept = (state.storedMarks ?? state.selection.$from.marks()).filter(
              (mark) => !types.includes(mark.type),
            );
            tr.setStoredMarks(kept);
            return true;
          }
          // Toutes les plages : plusieurs cellules d'un tableau en font une chacune.
          for (const { $from, $to } of ranges)
            for (const type of types) tr.removeMark($from.pos, $to.pos, type);
          return true;
        },
    };
  },
  addKeyboardShortcuts() {
    return { 'Mod-Shift-m': () => this.editor.commands.clearFormatting() };
  },
});

/** La sélection porte-t-elle une mise en forme qu'« Effacer la mise en forme » retirerait ? */
export function hasCharacterFormat(editor: Editor): boolean {
  const { state } = editor;
  const { empty, $from, ranges } = state.selection;
  const types = new Set(CHARACTER_MARKS.map((name) => state.schema.marks[name]).filter(Boolean));
  if (empty) return (state.storedMarks ?? $from.marks()).some((mark) => types.has(mark.type));
  let found = false;
  for (const range of ranges)
    state.doc.nodesBetween(range.$from.pos, range.$to.pos, (node) => {
      if (found) return false;
      if (node.isText && node.marks.some((mark) => types.has(mark.type))) found = true;
      return !found;
    });
  return found;
}
