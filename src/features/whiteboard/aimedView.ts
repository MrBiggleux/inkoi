import { fitRect, type View } from './geometry';
import { objectBox } from './model';
import type { BoardSession } from './session';

/**
 * Vue d'un tableau ouvert sur un cadre (bloc d'un document, lot W1.7) : le cadre, avec la marge
 * du plan (`goToFrame`) ; `null` (tout le tableau) : ses bornes. `undefined`, ou un cadre que le
 * tableau n'a plus : pas de vue visée.
 */
export function aimedView(
  session: Pick<BoardSession, 'frames' | 'bounds'>,
  frameId: string | null | undefined,
  width: number,
  height: number,
  /** Hauteur que l'en-tête de la page occupe en haut du canevas : rien ne se cadre dessous. */
  top = 0,
): View | null {
  if (frameId === undefined) return null;
  const frame = frameId === null ? null : session.frames.find((f) => f.id === frameId);
  const rect = frame ? objectBox(frame) : frameId === null ? session.bounds() : null;
  return rect ? fitRect(rect, width, height, frame ? 0.25 : 0.1, top) : null;
}
