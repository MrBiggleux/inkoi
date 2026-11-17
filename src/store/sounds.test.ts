import { beforeEach, describe, expect, it, vi } from 'vitest';

const settings = new Map<string, unknown>();
vi.mock('@/lib/backend', () => ({
  backend: {
    getSetting: async (key: string) => settings.get(key) ?? null,
    setSetting: async (key: string, value: unknown) => void settings.set(key, value),
  },
}));
const synthesize = vi.fn();
vi.mock('@/lib/sounds', () => ({ synthesize }));

const { playSound, startInterfaceSounds, useSounds } = await import('./sounds');

beforeEach(() => {
  settings.clear();
  synthesize.mockClear();
  useSounds.setState({ enabled: false });
});

describe('sons discrets (#83)', () => {
  it('sont désactivés par défaut : rien ne joue', async () => {
    await useSounds.getState().load();
    expect(useSounds.getState().enabled).toBe(false);
    playSound('page');
    expect(synthesize).not.toHaveBeenCalled();
  });

  it('jouent une fois activés, réglage enregistré, aperçu à l’activation', () => {
    useSounds.getState().setEnabled(true);
    expect(settings.get('ui.sounds')).toBe(true);
    expect(synthesize).toHaveBeenCalledWith('check');
    playSound('drop');
    expect(synthesize).toHaveBeenLastCalledWith('drop');
  });

  it('une case cochée fait un son, une case décochée aucun', () => {
    useSounds.setState({ enabled: true });
    const stop = startInterfaceSounds();
    const box = document.createElement('input');
    box.type = 'checkbox';
    document.body.append(box);
    box.click();
    expect(synthesize).toHaveBeenCalledWith('check');
    synthesize.mockClear();
    box.click();
    expect(synthesize).not.toHaveBeenCalled();
    stop();
    box.remove();
  });
});
