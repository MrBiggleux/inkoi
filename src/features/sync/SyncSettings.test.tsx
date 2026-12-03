// Réglages › Synchronisation : ce que montre chaque état (jamais relié, verrouillé, relié, coffre
// absent), où l'on cherche « rejoindre » et « changer de dossier », et le focus, qui ne retombe
// jamais sur `<body>` quand l'écran change d'état.
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/lib/backend', async (original) => {
  const actual = await original<typeof import('@/lib/backend')>();
  return {
    ...actual,
    backend: {
      ...actual.backend,
      syncStatus: vi.fn(),
      syncChooseFolder: vi.fn(),
      syncInspectFolder: vi.fn(),
      syncCheckFolder: vi.fn(),
      syncConnect: vi.fn(),
      syncUnlock: vi.fn(),
      syncNow: vi.fn(),
      syncDisconnect: vi.fn(),
      syncChooseDestination: vi.fn(),
      syncRelocate: vi.fn(),
      syncOldFolder: vi.fn(),
    },
  };
});

import { backend } from '@/lib/backend';
import { BackendError } from '@/lib/backend/errors';
import type { FolderInfo, RelocateResult, SyncStatus } from '@/lib/sync';
import { useSync } from '@/store/sync';
import { SyncSettings } from './SyncSettings';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const api = vi.mocked(backend);

const off: SyncStatus = {
  configured: false,
  unlocked: false,
  folder: null,
  deviceId: null,
  deviceName: 'PC du bureau',
  auto: false,
  lastSync: null,
  lastError: null,
  lastReport: null,
  previousFolder: null,
};
const on: SyncStatus = {
  ...off,
  configured: true,
  unlocked: true,
  folder: '/home/moi/OneDrive/Inkoi',
  deviceId: 'a'.repeat(32),
};
const locked: SyncStatus = { ...on, unlocked: false };
const missing: SyncStatus = { ...on, lastError: { code: 'syncFolderMissing' } };

const folder = (exists: boolean): FolderInfo => ({
  token: 'jeton-1',
  vaultDir: '/media/nas/Inkoi',
  exists,
  hasPages: exists,
  foreign: { total: 0, sample: [] },
});

/** Le coffre relié, trouvé dans un autre dossier ; l'ancien n'est plus lisible. */
const found = {
  token: 'jeton-2',
  vaultDir: '/media/nas/Inkoi',
  state: 'same-vault',
  sourceAvailable: false,
} as const;
const relinked: RelocateResult = {
  files: 0,
  bytes: 0,
  carried: 0,
  sourceMissing: true,
  unreadable: 0,
  journalDamaged: 0,
  healed: 0,
  journalGaps: 0,
  journalNewer: 0,
  republish: { pages: 0, docs: 0 },
  status: { ...on, folder: '/media/nas/Inkoi' },
};

let unmount: (() => void) | undefined;

async function show(status: SyncStatus) {
  api.syncStatus.mockResolvedValue(status);
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  unmount = () => act(() => root.unmount());
  await act(async () => root.render(<SyncSettings />));
}

const text = () => document.body.textContent!.replace(/\u202f|\u00a0/g, ' ');
const buttons = (label: string) =>
  [...document.querySelectorAll<HTMLButtonElement>('button')].filter(
    (b) => b.textContent!.trim() === label,
  );
const button = (label: string) => buttons(label)[0];
/** Comme au clavier : le bouton a le focus quand il est pressé. */
const press = (target: HTMLButtonElement) =>
  act(async () => {
    target.focus();
    expect(document.activeElement).toBe(target);
    target.click();
  });
const radio = (name: string) =>
  [...document.querySelectorAll<HTMLButtonElement>('[role="radio"]')].find((r) =>
    r.textContent!.includes(name),
  )!;
/** Saisit dans le n-ième champ secret affiché. */
const type = (value: string, index = 0, within: ParentNode = document) =>
  act(async () => {
    const field = within.querySelectorAll<HTMLInputElement>('.secret-input input')[index];
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(field, value);
    field.dispatchEvent(new Event('input', { bubbles: true }));
  });
/** Une image : le temps que l'écran rende le focus. */
const frame = () => act(() => new Promise((done) => setTimeout(done, 50)));
const escape = () =>
  act(async () => {
    document.activeElement!.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }),
    );
  });
const focusKept = () => {
  expect(document.activeElement).not.toBe(document.body);
  expect(document.activeElement?.isConnected).toBe(true);
};

beforeEach(() => {
  vi.resetAllMocks();
  api.syncCheckFolder.mockResolvedValue({ total: 0, sample: [] });
  api.syncNow.mockRejectedValue(new BackendError('syncBusy'));
  useSync.setState({ status: null, phase: 'off' });
});

afterEach(() => {
  unmount?.();
  unmount = undefined;
  document.body.replaceChildren();
});

describe('appareil jamais relié', () => {
  it('propose de créer ou de rejoindre avant tout choix de dossier', async () => {
    await show(off);
    expect(radio('Créer un coffre').getAttribute('aria-checked')).toBe('true');
    expect(radio('Rejoindre un coffre').getAttribute('aria-checked')).toBe('false');
    expect(text()).toContain('un sous-dossier « Inkoi » y sera créé');
    await press(radio('Rejoindre un coffre'));
    expect(text()).toContain('Le même dossier que sur votre autre appareil');
    expect(document.querySelectorAll('.btn.primary')).toHaveLength(1);
  });

  it('rejoindre : attend un coffre qui n’est pas encore là, sans en créer un ni perdre le focus', async () => {
    api.syncChooseFolder.mockResolvedValue(folder(false));
    await show(off);
    await press(radio('Rejoindre un coffre'));
    await press(button('Choisir un dossier…'));
    expect(text()).toContain('Aucun second coffre n’est créé');
    expect(document.activeElement).toBe(button('Changer'));
    expect(button('Créer le coffre et synchroniser')).toBeUndefined();

    api.syncInspectFolder.mockResolvedValue(folder(true));
    await press(button('Vérifier à nouveau'));
    expect(button('Rejoindre et synchroniser')).toBeDefined();
    expect(document.activeElement?.tagName).toBe('INPUT');
  });

  it('un dossier qui contient déjà un coffre ne laisse que « Rejoindre »', async () => {
    api.syncChooseFolder.mockResolvedValue(folder(true));
    await show(off);
    await press(button('Choisir un dossier…'));
    expect(text()).toContain('Coffre trouvé ici');
    expect(radio('Créer un coffre').disabled).toBe(true);
    expect(radio('Rejoindre un coffre').getAttribute('aria-checked')).toBe('true');
    expect(document.querySelectorAll('.btn.primary')).toHaveLength(1);
  });

  it('« Créer » revient avec un dossier vide, après un dossier qui contenait un coffre', async () => {
    api.syncChooseFolder.mockResolvedValueOnce(folder(true)).mockResolvedValueOnce(folder(false));
    await show(off);
    await press(button('Choisir un dossier…'));
    expect(radio('Rejoindre un coffre').getAttribute('aria-checked')).toBe('true');
    await press(button('Changer'));
    expect(radio('Créer un coffre').getAttribute('aria-checked')).toBe('true');
    expect(button('Créer le coffre et synchroniser')).toBeDefined();
    expect(text()).not.toContain('Aucun second coffre n’est créé');
  });

  it('crée : le cœur reçoit « create », sans reprise du coffre', async () => {
    api.syncChooseFolder.mockResolvedValue(folder(false));
    api.syncConnect.mockResolvedValue(on);
    await show(off);
    await press(button('Choisir un dossier…'));
    await type('grenier citron vélo tempête');
    await type('grenier citron vélo tempête', 1);
    await press(button('Créer le coffre et synchroniser'));
    expect(api.syncConnect.mock.calls).toEqual([
      [
        {
          folderToken: 'jeton-1',
          passphrase: 'grenier citron vélo tempête',
          deviceName: 'PC du bureau',
          remember: true,
          mode: 'create',
          replaceLocal: false,
        },
      ],
    ]);
  });

  it('rejoint : « join », et `replaceLocal` selon le choix', async () => {
    api.syncChooseFolder.mockResolvedValue(folder(true));
    api.syncConnect.mockRejectedValue(new BackendError('wrongPassphrase'));
    await show(off);
    // « Créer » était choisi : le dossier contient un coffre, il se rejoint quand même.
    await press(button('Choisir un dossier…'));
    await type('phrase');
    await press(button('Rejoindre et synchroniser'));
    expect(api.syncConnect.mock.lastCall![0]).toMatchObject({ mode: 'join', replaceLocal: false });
    await press(radio('Reprendre le coffre'));
    await press(button('Rejoindre et synchroniser'));
    expect(api.syncConnect.mock.lastCall![0]).toMatchObject({ mode: 'join', replaceLocal: true });
  });
});

describe('appareil relié', () => {
  it('offre « Changer de dossier… » en permanence, à côté de déplacer et copier', async () => {
    await show(on);
    for (const label of ['Changer de dossier…', 'Déplacer le coffre…', 'Copier le coffre…'])
      expect(buttons(label)).toHaveLength(1);
    expect(text()).toContain('Le coffre est déjà ailleurs');
    // Le chemin vers un autre coffre est écrit à côté de la déconnexion.
    expect(text()).toContain('Rejoindre un autre coffre');
    expect(text()).toContain('déconnectez d’abord cet appareil');
  });

  it('Échap ferme la fenêtre et rend le focus au bouton', async () => {
    await show(on);
    const change = button('Changer de dossier…');
    await press(change);
    expect(document.querySelector('[role="dialog"]')).not.toBeNull();
    await frame();
    expect(document.activeElement).toBe(button('Choisir le dossier…'));
    await escape();
    expect(document.querySelector('[role="dialog"]')).toBeNull();
    expect(document.activeElement).toBe(change);
  });

  it('se déconnecter mène à « Rejoindre un coffre », focus gardé', async () => {
    api.syncDisconnect.mockResolvedValue(off);
    await show(on);
    await press(button('Déconnecter cet appareil'));
    expect(api.syncDisconnect).not.toHaveBeenCalled();
    await press(button('Confirmer la déconnexion'));
    expect(radio('Rejoindre un coffre')).toBeDefined();
    await frame();
    focusKept();
  });

  it('garder l’ancien dossier retire l’avertissement sans perdre le focus', async () => {
    api.syncOldFolder.mockResolvedValue({ repaired: 0, status: on });
    await show({ ...on, previousFolder: '/home/moi/Ancien/Inkoi' });
    await press(button('Le garder'));
    expect(text()).not.toContain('/home/moi/Ancien/Inkoi');
    await frame();
    focusKept();
  });
});

describe('coffre verrouillé', () => {
  it('se déverrouille, change de dossier ou se déconnecte ; ni déplacer ni copier', async () => {
    await show(locked);
    expect(button('Déverrouiller')).toBeDefined();
    expect(buttons('Changer de dossier…')).toHaveLength(1);
    expect(button('Déconnecter cet appareil')).toBeDefined();
    expect(button('Déplacer le coffre…')).toBeUndefined();
    expect(button('Copier le coffre…')).toBeUndefined();
    expect(text()).toContain('/home/moi/OneDrive/Inkoi');
  });
});

describe('coffre absent de son dossier', () => {
  it('verrouillé : changer de dossier ne renvoie pas le formulaire de déverrouillage', async () => {
    api.syncUnlock.mockRejectedValue(new BackendError('syncFolderMissing'));
    api.syncChooseDestination.mockResolvedValue(found);
    api.syncRelocate.mockResolvedValue(relinked);
    await show(locked);
    await type('cheval correct agrafe');
    await press(button('Déverrouiller'));
    expect(text()).toContain('Le coffre n’est plus dans ce dossier');
    expect(buttons('Changer de dossier…')).toHaveLength(1);
    expect(button('Changer de dossier…').closest('form')).toBeNull();

    await press(button('Changer de dossier…'));
    const dialog = document.querySelector('[role="dialog"]')!;
    expect(dialog.closest('form')).toBeNull();
    await press(button('Choisir le dossier…'));
    await type('cheval correct agrafe', 0, dialog);
    await press(button('Relier cet appareil'));
    expect(api.syncRelocate).toHaveBeenCalledTimes(1);
    api.syncStatus.mockResolvedValue(relinked.status);
    await press(button('Fermer'));
    expect(api.syncUnlock).toHaveBeenCalledTimes(1);
    expect(text()).toContain('/media/nas/Inkoi');
    await frame();
    focusKept();
  });

  it('une fenêtre ouverte survit à l’avertissement qui paraît ou disparaît', async () => {
    await show(on);
    await press(button('Changer de dossier…'));
    // Un passage automatique découvre que le dossier manque, puis le retrouve.
    for (const status of [missing, on]) {
      await act(async () => useSync.getState().setStatus(status));
      expect(document.querySelector('[role="dialog"]')).not.toBeNull();
    }
    await act(async () => useSync.getState().setStatus(missing));
    await escape();
    await frame();
    focusKept();
  });

  it('l’avertissement porte le bouton, et le focus survit à sa disparition', async () => {
    api.syncChooseDestination.mockResolvedValue(found);
    api.syncRelocate.mockResolvedValue(relinked);
    await show(missing);
    expect(text()).toContain('Le coffre n’est plus dans ce dossier');
    // Un seul bouton : la section « Coffre » ne le répète pas.
    expect(buttons('Changer de dossier…')).toHaveLength(1);
    expect(button('Changer de dossier…').closest('.sync-notice')).not.toBeNull();
    await press(button('Changer de dossier…'));
    await press(button('Choisir le dossier…'));
    await press(button('Relier cet appareil'));
    api.syncStatus.mockResolvedValue(relinked.status);
    await press(button('Fermer'));
    expect(text()).not.toContain('Le coffre n’est plus dans ce dossier');
    expect(text()).toContain('/media/nas/Inkoi');
    await frame();
    focusKept();
  });
});
