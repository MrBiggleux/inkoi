/**
 * Versions des pages (V1.2, ADR 0018 §2) côté interface : avant une opération risquée lancée
 * d'ici (« Mettre en forme », « Traduire la page », relecture acceptée en bloc), l'état de la page
 * est gardé. Le cœur ne crée rien si la dernière version est identique.
 */
import { backend } from '@/lib/backend';
import type { VersionOrigin } from '@/lib/types';

/** Garde l'état actuel d'une page ; un échec n'empêche pas l'opération (rien n'est perdu de plus). */
export async function keepVersion(pageId: string, origin: VersionOrigin): Promise<void> {
  try {
    await backend.createVersion(pageId, { origin });
  } catch {
    // Page pas encore enregistrée, entrée du journal fermée : l'opération reste annulable (Ctrl+Z).
  }
}
