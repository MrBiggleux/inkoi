/*
 * Lecteurs de sons montés à l'écran, par pièce jointe. Une transcription lit une phrase et suit la
 * lecture par ici, sans tenir l'élément `<audio>` d'un bloc : il change avec la disposition de la
 * pièce jointe, et plusieurs blocs peuvent porter le même son (copie).
 */
export interface SoundPlayer {
  audio: HTMLAudioElement;
  playFrom: (seconds: number) => void;
}

const players = new Map<string, Set<SoundPlayer>>();
const followers = new Map<string, Set<(seconds: number) => void>>();

function add<T>(to: Map<string, Set<T>>, id: string, item: T): () => void {
  const items = to.get(id) ?? new Set<T>();
  to.set(id, items.add(item));
  return () => {
    items.delete(item);
    if (!items.size && to.get(id) === items) to.delete(id);
  };
}

/** Déclare un lecteur monté ; rend la fonction qui le retire. */
export const addPlayer = (id: string, player: SoundPlayer) => add(players, id, player);

/** Suit la lecture d'un son, quel que soit le bloc qui le joue ; rend la fonction qui arrête. */
export const followSound = (id: string, onTime: (seconds: number) => void) =>
  add(followers, id, onTime);

export const soundAt = (id: string, seconds: number) =>
  followers.get(id)?.forEach((onTime) => onTime(seconds));

/** Un seul lecteur à la fois pour un même son : les autres blocs qui le portent se taisent. */
export const pauseOthers = (id: string, audio: HTMLAudioElement) =>
  players.get(id)?.forEach((player) => {
    if (player.audio !== audio && !player.audio.paused) player.audio.pause();
  });

/**
 * Lit un son à partir d'un instant, dans un bloc de `root` : celui qui joue déjà, sinon un lecteur
 * visible, sinon le premier (en ligne ou en carte, son lecteur paraît alors).
 */
export function playSound(root: HTMLElement, id: string, seconds: number) {
  const here = [...(players.get(id) ?? [])].filter(({ audio }) => root.contains(audio));
  const player =
    here.find(({ audio }) => !audio.paused) ??
    here.find(({ audio }) => !audio.closest('[hidden]')) ??
    here[0];
  player?.playFrom(seconds);
}
