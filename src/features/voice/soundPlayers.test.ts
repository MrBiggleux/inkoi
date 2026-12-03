// Choix du lecteur d'un son porté par plusieurs blocs. Dans une page, l'ordre où les lecteurs
// s'enregistrent varie : il est imposé ici, dans les deux sens.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { addPlayer, playSound } from './soundPlayers';

const cleanups: (() => void)[] = [];
afterEach(() => cleanups.splice(0).forEach((fn) => fn()));

/** Lecteur monté dans `root` ; `hidden` : pièce jointe en ligne ou en carte, jamais jouée. */
function player(root: HTMLElement, { hidden = false, playing = false } = {}) {
  const block = document.createElement('div');
  block.hidden = hidden;
  const audio = document.createElement('audio');
  Object.defineProperty(audio, 'paused', { value: !playing });
  block.append(audio);
  root.append(block);
  return { audio, playFrom: vi.fn() };
}
type Player = ReturnType<typeof player>;
const register = (players: Player[]) =>
  players.forEach((one) => cleanups.push(addPlayer('son', one)));

describe.each([
  ['enregistrés dans l’ordre de la page', false],
  ['enregistrés dans l’ordre inverse', true],
])('même son dans plusieurs blocs, %s', (_, reversed) => {
  const order = (players: Player[]) => (reversed ? [...players].reverse() : players);

  it('en ligne puis en lecteur : le lecteur visible joue, pas la copie masquée', () => {
    const root = document.createElement('div');
    const quiet = player(root, { hidden: true });
    const visible = player(root);
    register(order([quiet, visible]));
    playSound(root, 'son', 2);
    expect(visible.playFrom).toHaveBeenCalledExactlyOnceWith(2);
    expect(quiet.playFrom).not.toHaveBeenCalled();
  });

  it('un bloc joue déjà : c’est lui qui est repris', () => {
    const root = document.createElement('div');
    const still = player(root);
    const playing = player(root, { playing: true });
    register(order([still, playing]));
    playSound(root, 'son', 2);
    expect(playing.playFrom).toHaveBeenCalledExactlyOnceWith(2);
    expect(still.playFrom).not.toHaveBeenCalled();
  });
});
