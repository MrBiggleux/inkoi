import { backend } from '@/lib/backend';
import type { QuickNoteDraft } from './note';

/**
 * Brouillon de la note rapide : gardé dans le stockage local de sa fenêtre, d'un lancement à
 * l'autre. Module léger (sans le convertisseur Markdown) : la vue des pièces jointes le lit aussi.
 */
export const DRAFT_KEY = 'notylus-quick-note-draft';

/**
 * Réglage où le cœur lit les pièces jointes du brouillon (M2.2, `QUICK_NOTE_DRAFT_KEY`) : un
 * enregistrement est écrit dans le dossier des pièces jointes avant que la note le soit, et le
 * brouillon est hors de la base. Sans ce réglage, il serait dit orphelin.
 */
export const DRAFT_FILES_KEY = 'quickNote.draftFiles';

/** Le brouillon enregistré, `null` s'il n'y en a pas ou s'il est illisible. */
export function readStoredDraft(): Partial<QuickNoteDraft> | null {
  try {
    const saved = JSON.parse(localStorage.getItem(DRAFT_KEY) ?? 'null') as QuickNoteDraft | null;
    return saved && typeof saved === 'object' ? saved : null;
  } catch {
    return null;
  }
}

/** Identifiants des pièces jointes d'un brouillon. */
export const draftFiles = (draft: Partial<QuickNoteDraft> | null): string[] =>
  (Array.isArray(draft?.audio) ? draft.audio : [])
    .map((file) => file?.id)
    .filter((id): id is string => typeof id === 'string');

/** Dit au cœur les pièces jointes du brouillon (celui donné, ou celui enregistré). */
export function recordDraftFiles(draft: Partial<QuickNoteDraft> | null = readStoredDraft()) {
  return backend.setSetting(DRAFT_FILES_KEY, draftFiles(draft));
}
