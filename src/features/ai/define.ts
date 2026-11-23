import type { EditorView } from '@tiptap/pm/view';
import { contextAround, definableTerm } from '@/lib/ai/define';
import { useAi } from '@/store/ai';
import { useDefinition } from '@/store/definition';

/** L'IA est configurée : les entrées « Définir » s'affichent. */
export const definitionAvailable = () => !!useAi.getState().config?.provider;

/**
 * Ouvre la définition de `from`–`to` (une sélection, ou le mot au curseur si elle est vide).
 * Le contexte est la phrase de son bloc : rien d'autre du document n'est envoyé. Renvoie
 * `false` si rien n'est définissable (plusieurs blocs, sélection trop longue, pas de mot).
 */
export function defineRange(view: EditorView, from: number, to: number, keyboard = false): boolean {
  if (!definitionAvailable()) return false;
  const { doc } = view.state;
  const $from = doc.resolve(from);
  const $to = doc.resolve(to);
  if (!$from.parent.isTextblock || !$from.sameParent($to) || $from.parent.type.spec.code)
    return false;
  const block = $from.parent;
  const start = $from.start();
  // Texte du bloc, une position par caractère (les nœuds en ligne deviennent des espaces).
  let text = '';
  block.forEach((child) => {
    text += child.isText ? (child.text ?? '') : ' '.repeat(child.nodeSize);
  });
  let a = from - start;
  let b = to - start;
  if (a === b) {
    // Curseur dans un mot : le mot entier (lettres, apostrophes et traits d'union).
    const word = /[\p{L}\p{M}'’-]/u;
    while (a > 0 && word.test(text[a - 1])) a--;
    while (b < text.length && word.test(text[b])) b++;
  }
  const term = definableTerm(text.slice(a, b));
  if (!term) return false;
  const left = view.coordsAtPos(start + a);
  const right = view.coordsAtPos(start + b);
  useDefinition.getState().open({
    view,
    term,
    context: contextAround(text, a, b),
    from: start + a,
    to: start + b,
    rect: {
      left: left.left,
      top: left.top,
      width: Math.max(1, right.right - left.left),
      height: left.bottom - left.top,
    },
    keyboard,
  });
  return true;
}
