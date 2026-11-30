// Place sur le disque (M2.1) : tailles lues dans le cœur, compactage avec son état « en cours »,
// sa taille avant et après, ses refus ; il attend la fin d'un allègement des pages.
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/lib/backend', async (original) => {
  const actual = await original<typeof import('@/lib/backend')>();
  return {
    ...actual,
    backend: { ...actual.backend, storageUsage: vi.fn(), compactDatabase: vi.fn() },
  };
});

import { useLighten } from '@/features/lighten/lighten';
import { describeError } from '@/i18n';
import { useLanguageStore } from '@/store/language';
import { backend } from '@/lib/backend';
import { BackendError } from '@/lib/backend/errors';
import type { Compaction } from '@/lib/types';
import { useToasts } from '@/store/toasts';
import { useCompaction } from './compaction';
import { StorageSettings } from './StorageSettings';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const usage = vi.mocked(backend.storageUsage);
const compact = vi.mocked(backend.compactDatabase);
let host: HTMLDivElement;
let unmount: () => void;

const sizes = (database: number, pendingIndexes: string[] = []) => ({
  database,
  versions: 42_000_000,
  attachments: 76_400_000,
  attachmentFiles: 94,
  pendingIndexes,
});

async function show() {
  host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  unmount = () => act(() => root.unmount());
  await act(async () => root.render(<StorageSettings />));
}

const button = () => host.querySelector<HTMLButtonElement>('.data-storage-run .btn')!;
const status = () => host.querySelector('.data-storage-run [role="status"]')!.textContent;
/** Ce qu'un lecteur d'écran annonce : le texte des zones vivantes de la carte. */
const live = () =>
  [...host.querySelectorAll('[role="status"], [role="alert"], [aria-live]')]
    .map((node) => node.textContent)
    .join(' | ')
    .replace(/\u202f|\u00a0/g, ' ');
const text = () => host.textContent!.replace(/\u202f|\u00a0/g, ' ');

const lightReport = () => ({
  pages: 1,
  images: 1,
  before: 1,
  after: 0,
  kept: [],
  metadataKept: [],
  readOnly: 0,
  failed: [],
  busy: [],
  evicted: 0,
  remaining: 0,
});

beforeEach(() => {
  usage.mockReset();
  compact.mockReset();
  useToasts.setState({ toasts: [] });
  useLighten.setState({ run: null, report: null });
  useCompaction.setState({ running: false, outcome: null, done: 0 });
});
afterEach(() => {
  vi.restoreAllMocks();
  unmount();
  host.remove();
});

describe('Place sur le disque', () => {
  it('montre la base, la part des versions et les pièces jointes, en Mo', async () => {
    usage.mockResolvedValue(sizes(142_700_544 + 46_020_432));
    await show();
    expect(text()).toContain('Base de données188,7 Mo');
    expect(text()).toContain('dont versions des pages42 Mo');
    expect(text()).toContain('Pièces jointes76,4 Mo, 94 fichiers');
    expect(text()).not.toContain('prochain lancement');
  });

  it('relecture de la PR 517 : un rattrapage d’index en échec est dit, avec son nom', async () => {
    usage.mockResolvedValue(sizes(188_700_000, ['rowTitles', 'inconnu']));
    await show();
    expect(text()).toContain(
      'À refaire au prochain lancement : titres des lignes proposés par « [[ », inconnu.',
    );
  });

  it('compacte : état « en cours », bouton gardé avec le focus, puis avant → après relus', async () => {
    usage.mockResolvedValueOnce(sizes(188_700_000)).mockResolvedValue(sizes(61_200_000));
    let finish!: (done: Compaction) => void;
    compact.mockReturnValue(new Promise((resolve) => (finish = resolve)));
    await show();
    button().focus();
    await act(async () => button().click());

    expect(status()).toContain('Compactage en cours');
    expect(button().getAttribute('aria-disabled')).toBe('true');
    expect(document.activeElement).toBe(button());
    // Un second clic pendant le passage ne relance rien.
    await act(async () => button().click());
    expect(compact).toHaveBeenCalledTimes(1);

    await act(async () =>
      finish({ before: 188_700_000, after: 61_200_000, pending: false, unchecked: null }),
    );
    expect(status()).toBe('');
    expect(button().getAttribute('aria-disabled')).toBe('false');
    expect(document.activeElement).toBe(button());
    expect(text()).toContain('Base compactée : 188,7 Mo → 61,2 Mo.');
    // Les tailles sont relues après le passage.
    expect(usage).toHaveBeenCalledTimes(2);
    expect(text()).toContain('Base de données61,2 Mo');
  });

  it('dit quand la base était déjà compacte, ou quand une lecture retient la place', async () => {
    usage.mockResolvedValue(sizes(20_000_000));
    compact.mockResolvedValueOnce({
      before: 20_010_000,
      after: 20_000_000,
      pending: false,
      unchecked: null,
    });
    await show();
    await act(async () => button().click());
    expect(text()).toContain('La base était déjà compacte : 20 Mo.');

    compact.mockResolvedValueOnce({
      before: 20_000_000,
      after: 31_000_000,
      pending: true,
      unchecked: null,
    });
    await act(async () => button().click());
    expect(text()).toContain('l’ancien fichier n’est pas encore rendu au disque');
  });

  it('dit la place qui manque sur le disque, dans la carte', async () => {
    usage.mockResolvedValue(sizes(188_700_000));
    compact.mockRejectedValue(new BackendError('diskSpace', '135000000', '80000000'));
    await show();
    await act(async () => button().click());
    expect(text()).toContain(
      'Il faut 135 Mo de libre sur le disque pour compacter la base, et il en reste 80 Mo.',
    );
    expect(useToasts.getState().toasts).toEqual([]);
  });

  it('un refus du cœur (synchronisation, import) est dit dans la carte, et annoncé', async () => {
    usage.mockResolvedValue(sizes(188_700_000));
    compact.mockRejectedValue(new BackendError('databaseBusy'));
    await show();
    await act(async () => button().click());
    expect(live()).toContain('La base est occupée');
    expect(useToasts.getState().toasts).toEqual([]);
    expect(button().getAttribute('aria-disabled')).toBe('false');
  });

  it('le compte rendu est annoncé : il est dans une zone vivante', async () => {
    usage.mockResolvedValue(sizes(188_700_000));
    compact.mockResolvedValue({
      before: 188_700_000,
      after: 61_200_000,
      pending: false,
      unchecked: null,
    });
    await show();
    await act(async () => button().click());
    expect(live()).toContain('Base compactée : 188,7 Mo → 61,2 Mo.');
  });

  it('Réglages fermés puis rouverts pendant un compactage : toujours en cours, puis son compte rendu', async () => {
    usage.mockResolvedValue(sizes(188_700_000));
    let finish!: (done: Compaction) => void;
    compact.mockReturnValue(new Promise((resolve) => (finish = resolve)));
    await show();
    await act(async () => button().click());
    unmount();
    host.remove();
    await show();
    expect(button().getAttribute('aria-disabled')).toBe('true');
    expect(status()).toContain('Compactage en cours');
    await act(async () => button().click());
    expect(compact).toHaveBeenCalledTimes(1);
    await act(async () =>
      finish({ before: 188_700_000, after: 61_200_000, pending: false, unchecked: null }),
    );
    expect(live()).toContain('Base compactée : 188,7 Mo → 61,2 Mo.');
  });

  it('une anomalie relevée après le compactage : dite telle quelle, et les tailles relues', async () => {
    usage.mockResolvedValueOnce(sizes(188_700_000)).mockResolvedValue(sizes(61_200_000));
    compact.mockRejectedValue(new BackendError('compactedDamaged', undefined, 'page 12'));
    await show();
    await act(async () => button().click());
    expect(live()).toContain(
      'La base a été compactée, mais son contrôle a ensuite relevé une anomalie',
    );
    expect(live()).not.toContain('rien n’a été modifié');
    expect(text()).toContain('Base de données61,2 Mo');
  });

  it('des tailles illisibles laissent la carte et son action', async () => {
    usage.mockRejectedValue(new BackendError('io', undefined, 'refusé'));
    compact.mockResolvedValue({
      before: 188_700_000,
      after: 61_200_000,
      pending: false,
      unchecked: null,
    });
    await show();
    expect(text()).toContain('Tailles indisponibles');
    expect(button()).not.toBeNull();
    await act(async () => button().click());
    expect(live()).toContain('Base compactée');
  });

  it('la zone vivante du compte rendu est là avant tout passage, vide', async () => {
    usage.mockResolvedValue(sizes(188_700_000));
    await show();
    const zone = host.querySelector('.data-storage-report');
    expect(zone?.getAttribute('role')).toBe('status');
    expect(zone?.textContent).toBe('');
  });

  it('une anomalie après la recopie, Réglages fermés : un message qui reste, et la carte rouverte le dit', async () => {
    usage.mockResolvedValue(sizes(188_700_000));
    let fail!: (error: unknown) => void;
    compact.mockReturnValue(new Promise((_, reject) => (fail = reject)));
    const push = vi.spyOn(useToasts.getState(), 'push');
    await show();
    await act(async () => button().click());
    unmount();
    host.remove();
    await act(async () => fail(new BackendError('compactedDamaged', undefined, 'page 12')));
    expect(push).toHaveBeenCalledTimes(1);
    const [shown, duration] = push.mock.calls[0];
    expect(shown.kind).toBe('error');
    expect(shown.message).toContain(
      'La base a été compactée, mais son contrôle a ensuite relevé une anomalie',
    );
    expect(duration).toBe(0);
    expect(shown.action?.label).toBeTruthy();
    await show();
    expect(live()).toContain('La base a été compactée, mais son contrôle');
  });

  it('une anomalie après la recopie ne s’efface pas quand un allègement passe', async () => {
    usage.mockResolvedValue(sizes(188_700_000));
    compact.mockRejectedValue(new BackendError('compactedDamaged', undefined, 'page 12'));
    await show();
    await act(async () => button().click());
    await act(async () =>
      useLighten.setState({ run: { done: 0, total: 1, title: 'x' }, report: null }),
    );
    expect(live()).toContain('La base a été compactée, mais son contrôle');
    await act(async () => useLighten.setState({ run: null, report: lightReport() }));
    expect(live()).toContain('La base a été compactée, mais son contrôle');
  });

  it('un échec se dit dans la langue affichée, même changée après coup', async () => {
    usage.mockResolvedValue(sizes(188_700_000));
    compact.mockRejectedValue(new BackendError('databaseBusy'));
    await show();
    await act(async () => button().click());
    expect(live()).toContain('La base est occupée');
    try {
      await act(async () => useLanguageStore.setState({ language: 'en' }));
      expect(live()).toContain('The database is busy');
    } finally {
      useLanguageStore.setState({ language: 'fr' });
    }
  });

  it('le détail technique ne suit pas un point final', () => {
    try {
      for (const language of ['fr', 'en', 'sr'] as const) {
        useLanguageStore.setState({ language });
        for (const code of ['databaseBusy', 'databaseDamaged', 'compactedDamaged'] as const)
          expect(describeError(new BackendError(code, undefined, 'page 12'))).not.toMatch(/\.\s*:/);
      }
    } finally {
      useLanguageStore.setState({ language: 'fr' });
    }
  });

  it('un contrôle empêché après le compactage est nommé, sans parler d’anomalie', async () => {
    usage.mockResolvedValue(sizes(61_200_000));
    compact.mockResolvedValue({
      before: 188_700_000,
      after: 61_200_000,
      pending: false,
      unchecked: 'interrupted',
    });
    await show();
    await act(async () => button().click());
    expect(live()).toContain('Base compactée : 188,7 Mo → 61,2 Mo.');
    expect(live()).toContain('Son contrôle n’a pas pu se faire (interrupted)');
    expect(live()).not.toContain('anomalie');
  });

  it('attend la fin d’un allègement des pages, puis relit les tailles', async () => {
    usage.mockResolvedValue(sizes(188_700_000));
    compact.mockResolvedValue({
      before: 188_700_000,
      after: 61_200_000,
      pending: false,
      unchecked: null,
    });
    await show();
    await act(async () => button().click());
    expect(text()).toContain('Base compactée');
    await act(async () =>
      useLighten.setState({ run: { done: 0, total: 3, title: 'Carnet' }, report: null }),
    );
    compact.mockClear();
    expect(status()).toBe('Le compactage attend la fin de l’allègement des pages.');
    expect(button().getAttribute('aria-disabled')).toBe('true');
    await act(async () => button().click());
    expect(compact).not.toHaveBeenCalled();

    const calls = usage.mock.calls.length;
    await act(async () =>
      useLighten.setState({
        run: null,
        report: {
          pages: 3,
          images: 4,
          before: 1,
          after: 0,
          kept: [],
          metadataKept: [],
          readOnly: 0,
          failed: [],
          busy: [],
          evicted: 0,
          remaining: 0,
        },
      }),
    );
    expect(status()).toBe('');
    expect(usage.mock.calls.length).toBe(calls + 1);
    // Le compte rendu d'avant l'allègement ne dit plus la taille de la base : il n'est plus montré.
    expect(text()).not.toContain('Base compactée');
  });
});
