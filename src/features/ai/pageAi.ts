import type { Editor, JSONContent } from '@tiptap/core';
import { Fragment, type Node as PMNode } from '@tiptap/pm/model';
import { cleanAnswer, translationPrompt } from '@/lib/ai';

/**
 * IA sur toute la page (#104, demande de l'auteur) : « Traduire la page » et « Mettre en forme ».
 * Logique pure, testée (`pageAi.test.ts`) ; l'exécution est dans `store/pageAi.ts`.
 *
 * Aucune perte : seuls partent les blocs que le Markdown rend à l'identique (paragraphes, titres,
 * listes, cases, citations, gras, liens…). Un bloc qui perdrait quelque chose à l'aller-retour
 * (couleur, mention, formule, ticket, image, base, code…) reste tel quel et coupe la suite en
 * morceaux (`runs`) ; il est compté dans `kept`.
 */

export type PageAiAction = { kind: 'translate'; language: string } | { kind: 'format' };

/** Morceau envoyé : blocs consécutifs de premier niveau, et leur Markdown. */
export interface PageRun {
  from: number;
  to: number;
  markdown: string;
}

/** Taille d'une demande (caractères de Markdown). */
export const RUN_CHARS = 6000;

/** Blocs qui peuvent passer par le Markdown. */
const TEXT_BLOCKS = new Set([
  'paragraph',
  'heading',
  'bulletList',
  'orderedList',
  'taskList',
  'blockquote',
]);

const markdownOf = (editor: Editor, node: PMNode) =>
  editor.markdown?.serialize({ type: 'doc', content: [node.toJSON() as JSONContent] }) ?? '';

/** Le bloc revient-il identique après Markdown → blocs ? */
export function roundTrips(editor: Editor, node: PMNode): boolean {
  if (!TEXT_BLOCKS.has(node.type.name) || !editor.markdown) return false;
  try {
    const back = editor.markdown.parse(markdownOf(editor, node)).content ?? [];
    return back.length === 1 && editor.schema.nodeFromJSON(back[0]).eq(node);
  } catch {
    return false;
  }
}

/** Morceaux à envoyer et nombre de blocs avec du texte gardés tels quels. */
export function pageRuns(editor: Editor, max = RUN_CHARS): { runs: PageRun[]; kept: number } {
  const runs: PageRun[] = [];
  let kept = 0;
  let run: { from: number; to: number; parts: string[]; size: number } | null = null;
  const flush = () => {
    if (run?.parts.length)
      runs.push({ from: run.from, to: run.to, markdown: run.parts.join('\n\n') });
    run = null;
  };
  editor.state.doc.forEach((node, pos) => {
    const end = pos + node.nodeSize;
    if (!node.textContent.trim()) {
      // Bloc sans texte (ligne vide, image, séparateur…) : il sépare les morceaux, sans être envoyé.
      flush();
      return;
    }
    if (!roundTrips(editor, node)) {
      // Le code ne se traduit pas et ne se met pas en forme : il n'est pas compté comme gardé.
      if (!node.type.spec.code) kept++;
      flush();
      return;
    }
    const markdown = markdownOf(editor, node);
    if (run && run.size + markdown.length > max) flush();
    run ??= { from: pos, to: end, parts: [], size: 0 };
    run.parts.push(markdown);
    run.to = end;
    run.size += markdown.length;
  });
  flush();
  return { runs, kept };
}

/** Consigne d'un morceau. */
export function pageRequest(action: PageAiAction, markdown: string) {
  const system =
    "Tu es l'assistant d'écriture intégré à Inkoi, une application de prise de notes. Tu reçois du Markdown et tu réponds uniquement par du Markdown, sans bloc de code autour ni commentaire.";
  const prompt =
    action.kind === 'translate'
      ? translationPrompt(action.language, markdown)
      : `Mets en forme le texte Markdown suivant pour le rendre plus lisible : titres, listes à puces ou numérotées, cases à cocher pour les actions, gras pour les termes clés, paragraphes courts. Ne change, n'ajoute ni ne retire aucune information et garde la langue du texte. Réponds uniquement par le Markdown.\n\n---\n${markdown}`;
  return { system, prompt, maxTokens: 8192, effort: 'low' as const };
}

/** Blocs d'une réponse Markdown, ou `null` si elle est vide ou illisible. */
export function answerBlocks(editor: Editor, answer: string): PMNode[] | null {
  const markdown = cleanAnswer(answer);
  if (!markdown || !editor.markdown) return null;
  try {
    const nodes = (editor.markdown.parse(markdown).content ?? []).map((json) =>
      editor.schema.nodeFromJSON(json),
    );
    return nodes.length ? nodes : null;
  } catch {
    return null;
  }
}

/**
 * Remplace les morceaux par leurs réponses, en une seule transaction (un seul « Annuler »). Les
 * morceaux sans réponse lisible restent tels quels. Renvoie le nombre de morceaux remplacés.
 */
export function applyRuns(
  editor: Editor,
  results: { run: PageRun; blocks: PMNode[] | null }[],
): number {
  const tr = editor.state.tr;
  let done = 0;
  // De la fin vers le début : les positions des morceaux précédents restent justes.
  for (const { run, blocks } of [...results].sort((a, b) => b.run.from - a.run.from)) {
    if (!blocks) continue;
    tr.replaceWith(run.from, run.to, Fragment.fromArray(blocks));
    done++;
  }
  if (done) editor.view.dispatch(tr.scrollIntoView());
  return done;
}
