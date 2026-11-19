import type { Node as PMNode } from '@tiptap/pm/model';
import { withoutThinking } from '@bestiaire/ai';
import { blockText } from '@/features/editor/spellcheck';

/**
 * « Relire et corriger » (#103) : logique pure, testée (`review.test.ts`). Le texte des blocs
 * choisis part en une ou plusieurs demandes ; le modèle répond par une liste de propositions
 * (extrait exact → remplacement, avec une raison courte), retrouvées dans le document puis
 * proposées une à une (`reviewPlugin.ts`, `ReviewPanel.tsx`). Rien n'est écrit sans accord.
 */

/** Bloc de texte envoyé : son numéro, sa position (début du contenu) et son texte. */
export interface ReviewSegment {
  i: number;
  from: number;
  text: string;
}

/** Proposition retrouvée dans le document. */
export interface ReviewProposal {
  id: string;
  from: number;
  to: number;
  original: string;
  replacement: string;
  reason: string;
}

/** Taille d'une demande (caractères de texte), pour rester loin des limites des modèles. */
export const BATCH_CHARS = 6000;

/**
 * Blocs de texte à relire, entre `from` et `to` (toute la page par défaut). Code exclu ; le code
 * en ligne et les nœuds (mentions, formules) sont remplacés par des espaces (`blockText`), ils ne
 * peuvent donc pas être réécrits.
 */
export function reviewSegments(doc: PMNode, from = 0, to = doc.content.size): ReviewSegment[] {
  const out: ReviewSegment[] = [];
  doc.nodesBetween(from, to, (node, pos) => {
    if (!node.isTextblock) return true;
    if (node.type.spec.code) return false;
    const text = blockText(node);
    if (text.trim()) out.push({ i: out.length, from: pos + 1, text });
    return false;
  });
  return out;
}

/** Découpe en demandes d'au plus `max` caractères (un bloc plus long part seul). */
export function batchSegments(segments: ReviewSegment[], max = BATCH_CHARS): ReviewSegment[][] {
  const batches: ReviewSegment[][] = [];
  let current: ReviewSegment[] = [];
  let size = 0;
  for (const segment of segments) {
    if (current.length && size + segment.text.length > max) {
      batches.push(current);
      current = [];
      size = 0;
    }
    current.push(segment);
    size += segment.text.length;
  }
  if (current.length) batches.push(current);
  return batches;
}

/**
 * Consignes de la relecture. Elles restent en français (comme les autres actions) et demandent
 * les raisons dans la langue de l'interface (`language` : son nom, « English »…).
 */
export function reviewRequest(segments: ReviewSegment[], language: string) {
  return {
    system:
      "Tu es le relecteur intégré à Inkoi, une application de prise de notes. Tu corriges l'orthographe, la grammaire, la ponctuation et les maladresses de style, sans changer le sens, la langue ni le ton du texte.",
    prompt:
      'Relis les blocs suivants (tableau JSON de { "i": numéro, "text": texte }). ' +
      'Réponds uniquement par un tableau JSON de propositions, sans commentaire ni bloc de code : ' +
      '[{ "i": numéro du bloc, "find": extrait exact et court du texte à remplacer, "replace": remplacement, "reason": raison en quelques mots } ]. ' +
      '"find" doit apparaître tel quel dans le texte du bloc ; une proposition par faute, la plus courte possible. ' +
      `Écris les raisons en ${language}. Réponds [] si tout est correct.` +
      `\n---\n${JSON.stringify(segments.map(({ i, text }) => ({ i, text: text.trim() })))}`,
    maxTokens: 4096,
    effort: 'low' as const,
  };
}

/** Tableau JSON de la réponse, même entouré de texte ou d'un bloc de code ; `[]` sinon. */
function jsonArray(answer: string): unknown[] {
  const text = withoutThinking(answer);
  const start = text.indexOf('[');
  const end = text.lastIndexOf(']');
  if (start < 0 || end <= start) return [];
  try {
    const value: unknown = JSON.parse(text.slice(start, end + 1));
    return Array.isArray(value) ? value : [];
  } catch {
    return [];
  }
}

/**
 * Propositions de la réponse retrouvées dans les blocs envoyés. Écartées : bloc inconnu, extrait
 * introuvable, remplacement identique, chevauchement d'une proposition déjà retenue. Un extrait
 * présent plusieurs fois dans un bloc vise sa première occurrence libre.
 */
export function parseReview(
  answer: string,
  segments: ReviewSegment[],
  nextId: () => string,
): ReviewProposal[] {
  const byIndex = new Map(segments.map((s) => [s.i, s]));
  const kept: ReviewProposal[] = [];
  const overlaps = (from: number, to: number) => kept.some((p) => from < p.to && to > p.from);
  for (const raw of jsonArray(answer)) {
    const item = raw as { i?: unknown; find?: unknown; replace?: unknown; reason?: unknown };
    const segment = typeof item.i === 'number' ? byIndex.get(item.i) : undefined;
    if (!segment || typeof item.find !== 'string' || typeof item.replace !== 'string') continue;
    if (!item.find || item.find === item.replace) continue;
    let at = segment.text.indexOf(item.find);
    while (at >= 0 && overlaps(segment.from + at, segment.from + at + item.find.length))
      at = segment.text.indexOf(item.find, at + 1);
    if (at < 0) continue;
    kept.push({
      id: nextId(),
      from: segment.from + at,
      to: segment.from + at + item.find.length,
      original: item.find,
      replacement: item.replace,
      reason: typeof item.reason === 'string' ? item.reason.trim() : '',
    });
  }
  return kept.sort((a, b) => a.from - b.from);
}
