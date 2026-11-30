import { Extension, getSchema, type AnyExtension } from '@tiptap/core';
import Document from '@tiptap/extension-document';
import Highlight from '@tiptap/extension-highlight';
import { Color, TextStyle } from '@tiptap/extension-text-style';
import { Node as PMNode } from '@tiptap/pm/model';
import StarterKit from '@tiptap/starter-kit';
import type { InlineJSON } from './footnoteModel';
import { Italic } from './italic';
import { mentionExtensions } from './mentions';
import { PageContext, PageMention } from './pageLinks';
import { NoBreakSpace } from './specialChars';
import { ClearFormatting, Subscript, Superscript } from './textMarks';

/**
 * Schéma de la petite fenêtre d'une note de bas de page (`FootnoteViews.tsx`) : un paragraphe, les
 * marques de caractère du document (exposant, indice, surlignage et couleur compris), liens et
 * mentions. Ce que ce schéma ne sait pas lire, la fenêtre ne le modifie pas (`noteReadable`).
 */

/** Évènement « valider la note » envoyé par la petite fenêtre (Entrée, Échap). */
export const SUBMIT = 'footnote-submit';

/** Schéma de la petite fenêtre : un seul paragraphe, marques, liens et mentions. */
export function noteExtensions(pageId: string | null): AnyExtension[] {
  return [
    Document.extend({ content: 'paragraph' }),
    StarterKit.configure({
      document: false,
      italic: false,
      heading: false,
      blockquote: false,
      bulletList: false,
      orderedList: false,
      listItem: false,
      listKeymap: false,
      codeBlock: false,
      horizontalRule: false,
      dropcursor: false,
      gapcursor: false,
      trailingNode: false,
      link: { openOnClick: false, autolink: true, defaultProtocol: 'https' },
    }),
    Italic,
    // Mêmes marques de caractère que le document : une note importée de Word (« 10³ ») ou collée
    // les garde, et « effacer la mise en forme » y marche aussi.
    Highlight.configure({ multicolor: true }),
    TextStyle,
    Color,
    Superscript,
    Subscript,
    ClearFormatting,
    // ⌘/Ctrl + Maj + Espace, comme dans le document.
    NoBreakSpace,
    PageContext.configure({ pageId }),
    PageMention,
    ...mentionExtensions,
    // Après les suggestions (priorité plus basse) : Entrée choisit d'abord une mention proposée.
    Extension.create({
      name: 'footnoteSubmit',
      priority: 50,
      // Relayé au formulaire par un évènement du DOM : il est seul à savoir enregistrer.
      addKeyboardShortcuts() {
        const submit = () => {
          this.editor.view.dom.dispatchEvent(new Event(SUBMIT, { bubbles: true }));
          return true;
        };
        return { Enter: submit, Escape: submit };
      },
    }),
  ];
}

/**
 * La petite fenêtre peut-elle lire ce texte de note sans rien perdre ? Un nœud ou une marque que son
 * schéma ne connaît pas (version plus récente, marque ajoutée au document mais pas ici) ferait
 * ouvrir une note vide, que la fermeture supprimerait. Ne dépend pas de la liste des marques.
 */
export function noteReadable(
  content: readonly InlineJSON[],
  pageId: string | null = null,
): boolean {
  try {
    const schema = getSchema(noteExtensions(pageId));
    PMNode.fromJSON(schema, { type: 'doc', content: [{ type: 'paragraph', content }] }).check();
    return true;
  } catch {
    return false;
  }
}
