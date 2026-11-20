/**
 * Notes vocales (#321) : contrat avec le moteur (`src-tauri/src/recordings.rs`).
 *
 * Un enregistrement est écrit au fil de l'eau (un morceau par seconde) : interrompu par une
 * fermeture ou un plantage, il se retrouve au lancement suivant. Aucun son ne quitte l'appareil.
 */

export interface Recording {
  id: string;
  /** Type du son (`audio/webm;codecs=opus`, `audio/mp4`…). */
  mime: string;
  /** Début (ISO 8601). */
  startedAt: string;
  /** Page où l'enregistrement a commencé. */
  pageId: string | null;
  /** Octets déjà écrits. */
  size: number;
}

/** Pièce jointe obtenue à l'arrêt (attributs du bloc fichier). */
export interface FinishedRecording {
  id: string;
  name: string;
  mime: string;
  size: number;
}

/** Types d'enregistrement, par ordre de préférence (Opus en WebM, sinon M4A, sinon Ogg). */
export const RECORDING_TYPES = ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4', 'audio/ogg'];

/** Premier type que le navigateur (la WebView) sait enregistrer ; `''` : celui par défaut. */
export function recordingType(
  supported: (type: string) => boolean = (type) =>
    typeof MediaRecorder !== 'undefined' && MediaRecorder.isTypeSupported(type),
): string {
  return RECORDING_TYPES.find(supported) ?? '';
}
