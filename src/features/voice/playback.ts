/** Lecture des notes vocales (#321) : vitesses et position gardée sur l'appareil. */

export const SPEEDS = [1, 1.5, 2];
const POSITIONS_KEY = 'notylus-audio-positions';
/** Positions gardées au plus (les plus récentes). */
const MAX_POSITIONS = 200;

type Positions = Record<string, number>;

function readPositions(): Positions {
  try {
    const raw: unknown = JSON.parse(localStorage.getItem(POSITIONS_KEY) ?? '{}');
    return raw && typeof raw === 'object' ? (raw as Positions) : {};
  } catch {
    return {};
  }
}

/** Position de lecture d'un son, mémorisée sur cet appareil (confort, rien d'essentiel). */
export function savedPosition(id: string): number {
  const value = readPositions()[id];
  return typeof value === 'number' && Number.isFinite(value) ? value : 0;
}

export function savePosition(id: string, seconds: number) {
  const positions = readPositions();
  delete positions[id];
  // Presque à la fin : la prochaine lecture repart du début.
  if (seconds > 1) positions[id] = Math.round(seconds * 10) / 10;
  const entries = Object.entries(positions).slice(-MAX_POSITIONS);
  try {
    localStorage.setItem(POSITIONS_KEY, JSON.stringify(Object.fromEntries(entries)));
  } catch {
    // Stockage plein ou refusé : la position n'est simplement pas gardée.
  }
}
