/**
 * « Mettre en forme » une transcription par l'IA (#322) : le texte des phrases (jamais le son)
 * part au fournisseur choisi, par morceaux pour les longs enregistrements, et revient en
 * Markdown : titre, résumé, sections, tâches à cocher, dates en mentions.
 */
import type { JSONContent } from '@tiptap/core';
import { formatTimestamp, type TranscriptSegment } from '@/lib/transcribe';

/** Taille d'un morceau envoyé (caractères). */
export const CHUNK_CHARS = 12_000;

/** Texte horodaté de la transcription, en morceaux coupés entre deux phrases. */
export function transcriptChunks(segments: TranscriptSegment[], max = CHUNK_CHARS): string[] {
  const chunks: string[] = [];
  let current: string[] = [];
  let size = 0;
  for (const segment of segments) {
    const line = `[${formatTimestamp(segment.start)}] ${segment.text.trim()}`;
    if (current.length && size + line.length > max) {
      chunks.push(current.join('\n'));
      current = [];
      size = 0;
    }
    current.push(line);
    size += line.length + 1;
  }
  if (current.length) chunks.push(current.join('\n'));
  return chunks;
}

const SYSTEM =
  "Tu es l'assistant d'écriture intégré à Inkoi, une application de prise de notes. Tu reçois la transcription horodatée d'une note vocale et tu réponds uniquement par du Markdown, sans bloc de code autour ni commentaire.";

/**
 * Consigne d'un morceau. Le premier donne le titre et le résumé ; les suivants continuent. Les
 * dates sont écrites `@AAAA-MM-JJ` (relatives résolues d'après `today`), puis deviennent des
 * mentions de date (`datesToMentions`).
 */
export function formatRequest(chunk: string, index: number, count: number, today: string) {
  const part =
    count > 1 ? `Ceci est la partie ${index + 1} sur ${count} de la transcription.\n` : '';
  const head =
    index === 0
      ? 'Commence par un titre de niveau 1 qui résume le sujet, puis une section « Résumé » de deux à quatre phrases. Ensuite, organise le contenu en sections (titres de niveau 2).'
      : 'Continue la mise en forme : sections (titres de niveau 2), sans nouveau titre de niveau 1 ni nouveau résumé.';
  const prompt = `${part}${head} Mets les actions à faire en cases à cocher (« - [ ] »), dans une section dédiée si elles sont plusieurs. Écris chaque date sous la forme @AAAA-MM-JJ (aujourd'hui : ${today} ; résous « lundi », « demain »… d'après cette date). Corrige la ponctuation et les répétitions de l'oral, mais n'invente, n'ajoute ni ne retire aucune information, et garde la langue de la transcription. Retire les horodatages.\n\n---\n${chunk}`;
  return { system: SYSTEM, prompt, maxTokens: 8192, effort: 'low' as const };
}

const DATE_TOKEN = /@(\d{4}-\d{2}-\d{2})\b/g;

const validDate = (date: string) => {
  const parsed = new Date(`${date}T00:00:00Z`);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().startsWith(date);
};

/** Remplace les dates `@AAAA-MM-JJ` des textes par des mentions de date (hors code). */
export function datesToMentions(
  nodes: JSONContent[],
  newId: () => string = () => crypto.randomUUID(),
): JSONContent[] {
  return nodes.map((node) => {
    if (node.type === 'codeBlock' || node.marks?.some((m) => m.type === 'code')) return node;
    if (node.type === 'text' && typeof node.text === 'string' && DATE_TOKEN.test(node.text)) {
      DATE_TOKEN.lastIndex = 0;
      return { type: '__split', content: splitText(node, newId) };
    }
    if (!node.content) return node;
    const content = datesToMentions(node.content, newId).flatMap((child) =>
      child.type === '__split' ? (child.content ?? []) : [child],
    );
    return { ...node, content };
  });
}

function splitText(node: JSONContent, newId: () => string): JSONContent[] {
  const text = node.text ?? '';
  const out: JSONContent[] = [];
  let last = 0;
  for (const match of text.matchAll(DATE_TOKEN)) {
    const date = match[1];
    if (!validDate(date)) continue;
    if (match.index > last) out.push({ ...node, text: text.slice(last, match.index) });
    out.push({ type: 'dateMention', attrs: { id: newId(), date } });
    last = match.index + match[0].length;
  }
  if (last < text.length) out.push({ ...node, text: text.slice(last) });
  return out;
}
