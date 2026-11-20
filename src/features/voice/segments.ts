import type { TranscriptSegment } from '@/lib/transcribe';

/** Phrases valides d'un bloc de transcription (#322). */
export const segmentsOf = (value: unknown): TranscriptSegment[] =>
  Array.isArray(value)
    ? value.filter(
        (s): s is TranscriptSegment =>
          !!s && typeof s === 'object' && typeof (s as TranscriptSegment).text === 'string',
      )
    : [];
