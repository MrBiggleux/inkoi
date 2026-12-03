import type { TranscriptSegment } from '@/lib/transcribe';

/**
 * Corrections d'une transcription, en fonctions pures. Une phrase se reconnaît à son moment dans le
 * son, pas à son rang : le rang change quand une autre phrase est retirée, ici ou ailleurs.
 */
export interface Phrase {
  key: string;
  segment: TranscriptSegment;
  /** Déjà retirée du document ; son champ reste là jusqu'à la fin de la correction. */
  removed: boolean;
}

/** Phrases vidées et retirées pendant la correction, par clé. */
export type Removed = ReadonlyMap<string, TranscriptSegment>;

/** Texte tapé pour une phrase, avec la phrase telle qu'elle était. */
export type Edits = ReadonlyMap<string, { segment: TranscriptSegment; text: string }>;

const inOrder = (phrases: Phrase[]) =>
  phrases.sort((a, b) => a.segment.start - b.segment.start || a.segment.end - b.segment.end);

/** Phrases à montrer : celles du document, et à leur place celles que l'on vient d'en retirer. */
export function phrasesOf(segments: TranscriptSegment[], removed: Removed): Phrase[] {
  const twins = new Map<string, number>();
  const keys = new Set<string>();
  const phrases = segments.map((segment): Phrase => {
    const moment = `${segment.start}-${segment.end}`;
    const rank = twins.get(moment) ?? 0;
    twins.set(moment, rank + 1);
    const key = `${moment}-${rank}`;
    keys.add(key);
    return { key, segment, removed: false };
  });
  // Revenue dans le document entre-temps (Annuler) : c'est celle du document qui compte.
  const gone = [...removed].filter(([key]) => !keys.has(key));
  return gone.length
    ? inOrder([...phrases, ...gone.map(([key, segment]) => ({ key, segment, removed: true }))])
    : phrases;
}

/**
 * Les phrases du document une fois corrigées (le même tableau si rien ne change), et celles
 * retirées. Un texte tapé pour une phrase disparue entre-temps la remet à sa place. `finished` :
 * une phrase laissée vide est retirée, sauf si c'est la dernière.
 */
export function applyEdits(
  segments: TranscriptSegment[],
  removed: Removed,
  edits: Edits,
  finished: boolean,
): { segments: TranscriptSegment[]; removed: Removed } {
  const phrases = phrasesOf(segments, removed);
  const known = new Set(phrases.map((phrase) => phrase.key));
  const lost = [...edits].filter(([key]) => !known.has(key));
  if (lost.length) {
    phrases.push(...lost.map(([key, { segment }]) => ({ key, segment, removed: true })));
    inOrder(phrases);
  }
  const next: TranscriptSegment[] = [];
  const gone = new Map(removed);
  for (const { key, segment, removed: absent } of phrases) {
    const text = edits
      .get(key)
      ?.text.replace(/\s*\n\s*/g, ' ')
      .trim();
    if (text) {
      next.push(text === segment.text ? segment : { ...segment, text });
      gone.delete(key);
    } else if (text === '' && finished && !absent) gone.set(key, segment);
    else if (!absent) next.push(segment);
  }
  // Toutes vidées : la dernière reste dans le document, les autres gardent leur champ.
  const last = phrases.findLast((phrase) => !phrase.removed);
  if (!next.length && last) {
    next.push(last.segment);
    gone.delete(last.key);
  }
  const same = next.length === segments.length && next.every((s, i) => s === segments[i]);
  return { segments: same ? segments : next, removed: gone };
}
