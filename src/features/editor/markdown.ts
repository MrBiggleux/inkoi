import { Extension, type Editor } from '@tiptap/core';
import { Markdown } from '@tiptap/markdown';
import { Plugin, PluginKey } from '@tiptap/pm/state';
import { USER_INSERT } from './imagePending';
import { holdsBlocks } from './nesting';

/** Début de ligne Markdown : titre, liste, tâche, citation, bloc de code, tableau, séparateur. */
const BLOCK = /^(#{1,6}\s+\S|[-*+]\s+\S|\d{1,3}[.)]\s+\S|>\s?\S?|```|~~~|\|.+\||(?:[-*_]\s*){3,}$)/;
/** Mise en forme en ligne : gras, code, lien, barré. */
const INLINE = /(\*\*[^*\n]+\*\*|__[^_\n]+__|`[^`\n]+`|\[[^\]\n]+\]\([^)\s]+\)|~~[^~\n]+~~)/;

/** Le texte contient-il du Markdown (au moins un élément de structure ou de mise en forme) ? */
export function looksLikeMarkdown(text: string): boolean {
  return text.split(/\r?\n/).some((line) => BLOCK.test(line.trimStart())) || INLINE.test(text);
}

/**
 * Le presse-papiers porte-t-il déjà une mise en forme ? Une page web ou un document copiés
 * gardent leur HTML ; un éditeur de code ou un terminal n'y mettent que du texte coloré.
 */
const RICH_HTML = /<(h[1-6]|ul|ol|li|table|blockquote|strong|b|em|i|a|pre)[\s>]/i;

/** Lignes qui restent groupées (listes, tableaux, citations) au lieu de devenir des paragraphes. */
const GROUPED = /^\s*([-*+]\s|\d{1,3}[.)]\s|\||>)/;

/**
 * Texte Markdown des blocs : paragraphes séparés par une ligne vide, mais lignes d'une même
 * liste, d'un même tableau ou d'un même bloc de code laissées ensemble.
 */
export function joinMarkdownLines(lines: string[]): string {
  let fence = false;
  return lines.reduce((out, line, i) => {
    if (i === 0) {
      fence = /^\s*(```|~~~)/.test(line);
      return line;
    }
    const previous = lines[i - 1];
    const separator = fence || (GROUPED.test(previous) && GROUPED.test(line)) ? '\n' : '\n\n';
    if (/^\s*(```|~~~)/.test(line)) fence = !fence;
    return out + separator + line;
  }, '');
}

/** Remplace les blocs sélectionnés (ou celui du curseur) par leur interprétation Markdown. */
export function interpretMarkdown(editor: Editor): boolean {
  const { $from, $to } = editor.state.selection;
  // Blocs couverts par la sélection dans leur conteneur commun (la page, un encadré, le contenu
  // d'un bloc dépliant…) : tout le document après « Tout sélectionner », jamais le conteneur entier
  // quand le curseur est dans un de ses blocs.
  const range = $from.blockRange($to, holdsBlocks);
  const from = range ? range.start : $from.depth ? $from.before(1) : $from.pos;
  const to = range ? range.end : $to.depth ? $to.after(1) : $to.pos;
  const lines: string[] = [];
  editor.state.doc.nodesBetween(from, to, (node) => {
    if (!node.isTextblock) return true;
    lines.push(node.textContent);
    return false;
  });
  const text = joinMarkdownLines(lines);
  if (!looksLikeMarkdown(text)) return false;
  return editor
    .chain()
    .focus()
    .insertContentAt({ from, to }, text, { contentType: 'markdown' })
    .run();
}

/** Collage de Markdown (titres, listes, tableaux…) : interprété plutôt que gardé en texte brut. */
const MarkdownPaste = Extension.create({
  name: 'markdownPaste',
  addProseMirrorPlugins() {
    const editor = this.editor;
    return [
      new Plugin({
        key: new PluginKey('markdownPaste'),
        props: {
          handlePaste: (view, event) => {
            const text = event.clipboardData?.getData('text/plain') ?? '';
            const html = event.clipboardData?.getData('text/html') ?? '';
            if (!text.trim() || RICH_HTML.test(html) || !looksLikeMarkdown(text)) return false;
            // Dans un bloc de code, le Markdown reste du code.
            if (view.state.selection.$from.parent.type.spec.code) return false;
            // Marqué comme un collage : une image `data:` du Markdown devient une pièce jointe
            // (`imagePending.ts`), au lieu d'entrer telle quelle dans le document.
            return editor
              .chain()
              .setMeta(USER_INSERT, true)
              .insertContent(text, { contentType: 'markdown' })
              .run();
          },
        },
      }),
    ];
  },
});

export const markdownExtensions = [Markdown, MarkdownPaste];
