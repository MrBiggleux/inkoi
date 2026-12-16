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
import type { FolderInfo, RelocateResult, SyncReport, SyncStatus } from '@/lib/sync';
import { useLanguageStore } from '@/store/language';
import { useSync } from '@/store/sync';
import { SyncIndicator } from './SyncIndicator';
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
  notDownloaded: 0,
  pendingPages: 0,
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
  useLanguageStore.setState({ language: 'fr' });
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

/** Compte rendu d'un passage, à compléter. */
const report = (extra: Partial<SyncReport> = {}): SyncReport => ({
  sent: 0,
  received: 0,
  deleted: 0,
  conflicts: [],
  changed: [],
  attachmentsSent: 0,
  attachmentsReceived: 0,
  attachmentsSetAside: 0,
  attachmentsUnremoved: 0,
  unreadable: 0,
  notDownloaded: 0,
  postponed: 0,
  newer: 0,
  docsSent: 0,
  docsReceived: 0,
  migrated: null,
  devices: [{ id: 'a'.repeat(32), name: 'Mac', lastSync: new Date().toISOString() }],
  unreadDevices: [],
  ...extra,
});

/** Le Mac de l'issue : les fichiers du PC ne sont pas téléchargés, sa fiche ne se lit pas. */
const undownloaded: SyncStatus = {
  ...on,
  lastSync: new Date().toISOString(),
  lastReport: report({
    unreadable: 2,
    notDownloaded: 14,
    unreadDevices: ['3fa2c1'.padEnd(32, '0')],
  }),
};

describe('fichiers du coffre pas encore téléchargés (#659)', () => {
  const chips = () =>
    [...document.querySelectorAll('.sync-stats span')].map((s) =>
      s.textContent!.replace(/\u202f|\u00a0/g, ' '),
    );
  const devices = () =>
    [...document.querySelectorAll('.sync-devices li')].map((li) => li.textContent);

  it('montre les deux comptes, le message et l’appareil pas encore lu', async () => {
    await show(undownloaded);
    expect(chips()).toContain('14 fichiers du coffre pas encore sur cet appareil');
    expect(chips()).toContain('2 fichiers illisibles : relus au prochain passage');
    const notice = document.querySelector('.sync-notice[role="status"]')!;
    expect(notice.textContent).toContain('Le coffre n’est pas encore entièrement sur cet appareil');
    expect(notice.textContent).toContain('Rien n’est perdu');
    expect(notice.textContent).toContain('en entier sur cet appareil');
    expect(notice.textContent).toContain('« à la demande »');
    expect(devices()).toEqual([expect.stringContaining('Mac'), 'Appareil 3fa2c1pas encore lu']);
    const unread = document.querySelector('.sync-devices li.unread')!;
    expect(unread.getAttribute('title')).toContain('Présent dans le coffre');
  });

  it('dans les trois langues', async () => {
    useLanguageStore.setState({ language: 'en' });
    await show(undownloaded);
    expect(chips()).toContain('14 vault files not on this device yet');
    expect(chips()).toContain('2 unreadable files: read again on the next sync');
    expect(text()).toContain('The vault is not entirely on this device yet');
    expect(text()).toContain('Nothing is lost');
    expect(devices()).toContain('Device 3fa2c1not read yet');
    unmount?.();
    document.body.replaceChildren();

    useLanguageStore.setState({ language: 'sr' });
    await show({
      ...undownloaded,
      lastReport: report({ unreadable: 3, notDownloaded: 1, unreadDevices: ['b'.repeat(32)] }),
    });
    expect(chips()).toContain('1 datoteka iz sefa još nije na ovom uređaju');
    expect(chips()).toContain(
      '3 nečitljive datoteke: ponovo se čitaju pri sledećoj sinhronizaciji',
    );
    expect(text()).toContain('Sef još nije ceo na ovom uređaju');
    expect(text()).toContain('Ništa nije izgubljeno');
    expect(devices()).toContain('Uređaj bbbbbbjoš nije pročitan');
  });

  it('montre la liste quand le seul autre appareil n’est pas encore lu', async () => {
    // Premier passage du Mac : sa propre fiche n'est pas encore publiée, celle du PC ne se lit pas.
    await show({
      ...undownloaded,
      lastReport: report({
        notDownloaded: 3,
        devices: [],
        unreadDevices: ['3fa2c1'.padEnd(32, '0')],
      }),
    });
    expect(devices()).toEqual(['Appareil 3fa2c1pas encore lu']);
  });

  it('un coffre sain ne montre ni compte, ni message, ni appareil pas encore lu', async () => {
    await show({ ...on, lastSync: new Date().toISOString(), lastReport: report() });
    expect(chips().some((c) => c.includes('illisible') || c.includes('pas encore'))).toBe(false);
    expect(text()).not.toContain('Le coffre n’est pas encore entièrement');
    expect(document.querySelector('.sync-devices li.unread')).toBeNull();
  });

  it('l’indicateur le dit dans son titre, par un point d’avertissement', async () => {
    const host = document.createElement('div');
    document.body.append(host);
    const root = createRoot(host);
    unmount = () => act(() => root.unmount());
    useSync.setState({ status: undownloaded, phase: 'idle' });
    await act(async () => root.render(<SyncIndicator />));
    const indicator = document.querySelector<HTMLButtonElement>('.sync-indicator')!;
    expect(indicator.dataset.waiting).toBe('true');
    // L'icône dit « à télécharger » plutôt que « synchronisé ».
    expect(indicator.querySelector('.lucide-cloud-download')).not.toBeNull();
    expect(indicator.querySelector('.lucide-cloud-check')).toBeNull();
    expect(indicator.getAttribute('aria-label')).toMatch(
      /^Synchronisé .+ ; 14 fichiers du coffre ne sont pas encore sur cet appareil$/,
    );
    // En anglais et en serbe aussi.
    await act(async () => useLanguageStore.setState({ language: 'en' }));
    expect(indicator.getAttribute('aria-label')).toMatch(
      /; 14 vault files are not on this device yet$/,
    );
    await act(async () => useLanguageStore.setState({ language: 'sr' }));
    expect(indicator.getAttribute('aria-label')).toMatch(
      /; 14 datoteka iz sefa još nije na ovom uređaju$/,
    );
    // À jour, tout téléchargé : ni point ni phrase de plus.
    await act(async () =>
      useSync.setState({ status: { ...undownloaded, lastReport: report() }, phase: 'idle' }),
    );
    expect(indicator.dataset.waiting).toBeUndefined();
    expect(indicator.querySelector('.lucide-cloud-check')).not.toBeNull();
    expect(indicator.getAttribute('aria-label')).not.toContain(';');
    // En cours de passage, le compte d'avant ne s'affiche pas.
    await act(async () => useSync.setState({ status: undownloaded, phase: 'syncing' }));
    expect(indicator.dataset.waiting).toBeUndefined();
  });

  it('en échec ou verrouillé, l’indicateur dit sa phase, pas les fichiers en attente', async () => {
    const host = document.createElement('div');
    document.body.append(host);
    const root = createRoot(host);
    unmount = () => act(() => root.unmount());
    // Le dernier compte rendu a toujours des fichiers en attente : seule la phase change.
    const failed: SyncStatus = { ...undownloaded, lastError: { code: 'syncFolderMissing' } };
    useSync.setState({ status: failed, phase: 'error' });
    await act(async () => root.render(<SyncIndicator />));
    const indicator = document.querySelector<HTMLButtonElement>('.sync-indicator')!;
    // Sans `data-waiting`, la pastille garde la couleur de l'erreur (`sync.css`).
    expect(indicator.dataset.phase).toBe('error');
    expect(indicator.dataset.waiting).toBeUndefined();
    expect(indicator.querySelector('.lucide-cloud-alert')).not.toBeNull();
    expect(indicator.querySelector('.lucide-cloud-download')).toBeNull();
    expect(indicator.getAttribute('aria-label')).toMatch(/^Synchronisation en échec : /);
    expect(indicator.getAttribute('aria-label')).not.toContain('fichiers du coffre');

    await act(async () => useSync.setState({ status: undownloaded, phase: 'locked' }));
    expect(indicator.dataset.phase).toBe('locked');
    expect(indicator.dataset.waiting).toBeUndefined();
    expect(indicator.querySelector('.lucide-lock-keyhole')).not.toBeNull();
    expect(indicator.querySelector('.lucide-cloud-download')).toBeNull();
    expect(indicator.getAttribute('aria-label')).toBe(
      'Coffre verrouillé : cliquez pour le déverrouiller',
    );
  });
});
