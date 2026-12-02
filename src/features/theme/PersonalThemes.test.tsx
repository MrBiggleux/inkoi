// Mes thèmes (#92) : une liste illisible est signalée, rien ne peut s'y enregistrer, et elle est
// relue à l'ouverture du panneau (erreur passagère au lancement).
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const settings = new Map<string, unknown>();
const unreadable = new Set<string>();
vi.mock('@/lib/backend', async () => {
  const { refusingEngine } = await import('@/test/engineSettings');
  const engine = refusingEngine(settings);
  return {
    backend: {
      ...engine,
      getSetting: async (key: string) => {
        if (unreadable.has(key)) throw { code: 'unavailable' };
        return engine.getSetting(key);
      },
    },
  };
});

const { useThemeStore } = await import('@/store/theme');
const { PersonalThemes } = await import('./PersonalThemes');
const { PRESETS } = await import('./tokens');

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const bureau = { ...PRESETS.find((p) => p.id === 'brume')!, id: 'perso-1', name: 'Bureau' };
let host: HTMLDivElement;
let root: ReturnType<typeof createRoot>;

beforeEach(() => {
  settings.clear();
  unreadable.clear();
  settings.set('ui.themes', [bureau]);
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
  useThemeStore.setState({ personal: [], personalUnreadable: false });
});

const render = async () => {
  await act(async () => root.render(<PersonalThemes />));
};
const status = () => host.querySelector('[role="status"]')?.textContent ?? null;
const saveButton = () => host.querySelector<HTMLButtonElement>('button[type="submit"]');

describe('Mes thèmes', () => {
  it('liste illisible, et encore à l’ouverture : le panneau le dit, l’enregistrement est coupé', async () => {
    unreadable.add('ui.themes');
    useThemeStore.setState({ loaded: true, personal: [], personalUnreadable: true });
    await render();
    expect(status()).toContain('n’ont pas pu être lus');
    expect(saveButton()?.disabled).toBe(true);
    expect(settings.get('ui.themes')).toEqual([bureau]);
  });

  it('liste illisible au lancement, lisible à l’ouverture : relue et affichée', async () => {
    useThemeStore.setState({ loaded: true, personal: [], personalUnreadable: true });
    await render();
    expect(status()).toBeNull();
    expect(host.textContent).toContain('Bureau');
    expect(saveButton()?.disabled).toBe(false);
  });

  it('liste lue et vide : « Aucun thème enregistré », l’enregistrement est possible', async () => {
    useThemeStore.setState({ loaded: true, personal: [], personalUnreadable: false });
    await render();
    expect(host.textContent).toContain('Aucun thème enregistré');
    expect(status()).toBeNull();
    expect(saveButton()?.disabled).toBe(false);
  });
});
