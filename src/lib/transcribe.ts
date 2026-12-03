/**
 * Transcription des notes vocales sur l'appareil (#322) : contrat avec le moteur
 * (`src-tauri/src/transcribe.rs`, whisper.cpp) et fonctions pures.
 */

/** Modèle Whisper proposé (téléchargé à la demande, vérifié par son empreinte). */
export interface TranscribeModel {
  id: 'tiny' | 'base' | 'small';
  file: string;
  /** Taille en octets. */
  size: number;
  installed: boolean;
}

/** Phrase transcrite : début et fin en millisecondes. */
export interface TranscriptSegment {
  start: number;
  end: number;
  text: string;
}

export interface Transcript {
  /** Langue choisie ou détectée (`fr`, `en`, `sr`…). */
  language: string;
  segments: TranscriptSegment[];
}

/** `auto` : langue détectée par Whisper. */
export type TranscribeLanguage = 'auto' | 'fr' | 'en' | 'sr';

export const TRANSCRIBE_LANGUAGES: TranscribeLanguage[] = ['auto', 'fr', 'en', 'sr'];

/** Modèle et langue relus d'un réglage : la valeur par défaut remplace ce qui n'est pas reconnu. */
export const readTranscribeModel = (value: unknown): TranscribeModel['id'] =>
  value === 'tiny' || value === 'small' ? value : 'base';
export const readTranscribeLanguage = (value: unknown): TranscribeLanguage =>
  TRANSCRIBE_LANGUAGES.find((language) => language === value) ?? 'auto';

export interface TranscribeProgress {
  /** `download` : octets reçus ; `transcribe` : pour cent. */
  phase: 'download' | 'transcribe';
  done: number;
  total: number;
}

/** Fréquence attendue par Whisper. */
export const TRANSCRIBE_RATE = 16_000;

/** « 0:05 », « 12:30 », « 1:02:03 » (millisecondes). */
export function formatTimestamp(ms: number): string {
  const total = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = String(total % 60).padStart(2, '0');
  return h ? `${h}:${String(m).padStart(2, '0')}:${s}` : `${m}:${s}`;
}

/** Phrase en cours de lecture à `ms` (index), ou -1. */
export function segmentAt(segments: TranscriptSegment[], ms: number): number {
  return segments.findIndex((s) => ms >= s.start && ms < s.end);
}
