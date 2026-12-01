// Déplacer ou copier le coffre (M2.5) : ce que la fenêtre propose selon la destination, ce
// qu'elle envoie au cœur (un jeton, jamais un chemin), l'avancement, l'annulation, et l'ancien
// dossier, retiré seulement après confirmation.
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/lib/backend', async (original) => {
  const actual = await original<typeof import('@/lib/backend')>();
  return {
    ...actual,
    backend: {
      ...actual.backend,
      syncChooseDestination: vi.fn(),
      syncInspectDestination: vi.fn(),
      syncRelocate: vi.fn(),
      syncRelocateCancel: vi.fn(),
      syncOldFolder: vi.fn(),
    },
  };
});

import { answer, useConfirmations } from '@/bestiaire/confirm';
import { backend } from '@/lib/backend';
import { BackendError } from '@/lib/backend/errors';
import type {
  DestinationInfo,
  DestinationState,
  RelocateProgress,
  RelocateResult,
  SyncStatus,
} from '@/lib/sync';
import { useToasts } from '@/store/toasts';
import { outcomeOf } from './relocate';
import { OldFolderNotice, RelocateDialog } from './RelocateVault';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const choose = vi.mocked(backend.syncChooseDestination);
const inspect = vi.mocked(backend.syncInspectDestination);
const relocate = vi.mocked(backend.syncRelocate);
const cancelRelocate = vi.mocked(backend.syncRelocateCancel);
const oldFolder = vi.mocked(backend.syncOldFolder);

const status = (patch: Partial<SyncStatus> = {}): SyncStatus => ({
  configured: true,
  unlocked: true,
  folder: '/home/moi/OneDrive/Inkoi',
  deviceId: 'a'.repeat(32),
  deviceName: 'PC du bureau',
  auto: true,
  lastSync: null,
  lastError: null,
  lastReport: null,
  previousFolder: null,
  ...patch,
});

const destination = (state: DestinationState, sourceAvailable = true): DestinationInfo => ({
  token: 'jeton-1',
  vaultDir: '/media/usb/Inkoi',
  state,
  sourceAvailable,
});

const result = (patch: Partial<RelocateResult> = {}): RelocateResult => ({
  files: 42,
  bytes: 3_400_000,
  carried: 0,
  sourceMissing: false,
  status: status({ folder: '/media/usb/Inkoi', previousFolder: '/home/moi/OneDrive/Inkoi' }),
  ...patch,
});

let host: HTMLDivElement;
let unmount: (() => void) | undefined;
const onClose = vi.fn();
const onDone = vi.fn();

async function show(node: React.ReactNode) {
  host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  unmount = () => act(() => root.unmount());
  await act(async () => root.render(node));
}

/** La fenêtre est rendue hors de l'hôte (portail) : on cherche dans tout le document. */
const text = () => document.body.textContent!.replace(/\u202f|\u00a0/g, ' ');
const button = (label: string) =>
  [...document.querySelectorAll<HTMLButtonElement>('button')].find(
    (b) => b.textContent!.trim() === label,
  )!;
const click = (label: string) => act(async () => button(label).click());

beforeEach(() => {
  for (const mock of [choose, inspect, relocate, cancelRelocate, oldFolder]) mock.mockReset();
  cancelRelocate.mockResolvedValue();
  onClose.mockReset();
  onDone.mockReset();
  useToasts.setState({ toasts: [] });
});

afterEach(() => {
  unmount?.();
  unmount = undefined;
  document.body.replaceChildren();
});

describe('ce que permet la destination', () => {
  it('déplacer : dossier libre copié, coffre déjà là relié, le reste refusé', () => {
    expect(outcomeOf('move', destination('free'))).toEqual({ mode: 'move', note: 'free' });
    expect(outcomeOf('move', destination('same-vault')).mode).toBe('relink');
    for (const state of ['other-vault', 'occupied', 'current'] as const)
      expect(outcomeOf('move', destination(state)).mode).toBeNull();
    // Le dossier courant n'a plus le coffre : rien à copier, on attend qu'il arrive.
    expect(outcomeOf('move', destination('free', false))).toEqual({
      mode: null,
      note: 'notYet',
      recheck: true,
    });
  });

  it('copier : seulement dans un dossier libre, jamais sur une copie ni sur un autre coffre', () => {
    expect(outcomeOf('copy', destination('free')).mode).toBe('copy');
    expect(outcomeOf('copy', destination('same-vault'))).toEqual({
      mode: null,
      note: 'sameVaultCopy',
    });
    expect(outcomeOf('copy', destination('other-vault')).note).toBe('otherVault');
  });

  it('changer de dossier : seulement là où ce coffre se trouve déjà', () => {
    expect(outcomeOf('change', destination('same-vault')).mode).toBe('relink');
    expect(outcomeOf('change', destination('free')).mode).toBeNull();
    expect(outcomeOf('change', destination('other-vault')).mode).toBeNull();
  });
});

describe('la fenêtre', () => {
  const open = (intent: 'move' | 'copy' | 'change', current = status()) =>
    show(<RelocateDialog intent={intent} status={current} onClose={onClose} onDone={onDone} />);

  it('déplace : jeton envoyé, avancement, compte rendu, puis le nouvel état à la fermeture', async () => {
    choose.mockResolvedValue(destination('free'));
    let progress!: (progress: RelocateProgress) => void;
    let finish!: (result: RelocateResult) => void;
    relocate.mockImplementation((_, onProgress) => {
      progress = onProgress;
      return new Promise((resolve) => (finish = resolve));
    });
    await open('move');
    expect(button('Copier et relier cet appareil').disabled).toBe(true);
    // Le bouton du choix reste le même élément : il garde le focus au retour du dialogue natif.
    button('Choisir le dossier…').focus();
    await click('Choisir le dossier…');
    expect(text()).toContain('/media/usb/Inkoi');
    expect(text()).toContain('Dossier libre : le coffre y sera copié');
    expect(document.activeElement).toBe(button('Changer'));

    await click('Copier et relier cet appareil');
    const [request] = relocate.mock.calls[0];
    expect(request).toMatchObject({ folderToken: 'jeton-1', mode: 'move' });
    // Aucun chemin ne part vers le cœur, ni aucune phrase secrète (coffre déjà ouvert).
    expect(JSON.stringify(request)).not.toContain('/media');
    expect(request).not.toHaveProperty('passphrase');
    expect(text()).toContain('Préparation…');
    expect(document.activeElement).toBe(button('Annuler'));

    await act(async () =>
      progress({
        filesDone: 3,
        filesTotal: 42,
        bytesDone: 1_000_000,
        bytesTotal: 3_400_000,
        verifying: false,
      }),
    );
    expect(text()).toContain('3 sur 42 fichiers (3,4 Mo)');
    expect(document.querySelector('progress')!.value).toBe(1_000_000);
    await act(async () =>
      progress({
        filesDone: 42,
        filesTotal: 42,
        bytesDone: 3_400_000,
        bytesTotal: 3_400_000,
        verifying: true,
      }),
    );
    expect(text()).toContain('Contrôle de la copie…');

    await act(async () => finish(result()));
    expect(text()).toContain('Coffre déplacé : 42 fichiers copiés et contrôlés (3,4 Mo)');
    expect(text()).toContain('Sur vos autres appareils');
    // Le compte rendu reste affiché : l'écran des réglages n'apprend le changement qu'à la fermeture.
    expect(onDone).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(button('Fermer'));
    unmount!();
    unmount = undefined;
    expect(onDone).toHaveBeenCalledWith(result().status, 'move');
    expect(cancelRelocate).not.toHaveBeenCalled();
  });

  it('relie sans copier quand le dossier contient déjà ce coffre', async () => {
    choose.mockResolvedValue(destination('same-vault'));
    relocate.mockResolvedValue(result({ files: 0, bytes: 0, carried: 2 }));
    await open('move');
    await click('Choisir le dossier…');
    expect(text()).toContain('cet appareil y sera relié sans copier');
    await click('Relier cet appareil');
    expect(relocate.mock.calls[0][0]).toMatchObject({ mode: 'relink', folderToken: 'jeton-1' });
    expect(text()).toContain('Rien n’a été renvoyé');
    expect(text()).toContain('2 fichiers écrits par cet appareil depuis la copie');
  });

  it('refuse un autre coffre, un dossier occupé et le dossier courant', async () => {
    for (const [state, message] of [
      ['other-vault', 'Ce dossier contient un autre coffre'],
      ['occupied', 'Ce dossier contient déjà d’autres fichiers'],
      ['current', 'C’est déjà le dossier du coffre'],
    ] as const) {
      choose.mockResolvedValue(destination(state));
      await open('move');
      await click('Choisir le dossier…');
      expect(text()).toContain(message);
      expect(button('Copier et relier cet appareil').disabled).toBe(true);
      unmount!();
      document.body.replaceChildren();
    }
    unmount = undefined;
    expect(relocate).not.toHaveBeenCalled();
  });

  it('copie sans changer de dossier, et dit ce que la copie contient', async () => {
    choose.mockResolvedValue(destination('free'));
    relocate.mockResolvedValue(result({ status: status() }));
    await open('copy');
    expect(text()).toContain('Elle ne contient ni les réglages propres à cet appareil');
    expect(text()).toContain('Exporter toutes mes données');
    await click('Choisir le dossier…');
    await click('Copier le coffre');
    expect(relocate.mock.calls[0][0]).toMatchObject({ mode: 'copy' });
    expect(text()).toContain('Copie contrôlée : 42 fichiers (3,4 Mo)');
    unmount!();
    unmount = undefined;
    // Le dossier de synchronisation n'a pas changé : rien à annoncer.
    expect(onDone).not.toHaveBeenCalled();
  });

  it('ne copie pas sur une copie déjà là', async () => {
    choose.mockResolvedValue(destination('same-vault'));
    await open('copy');
    await click('Choisir le dossier…');
    expect(text()).toContain('contient déjà une copie de ce coffre');
    expect(button('Copier le coffre').disabled).toBe(true);
  });

  it('annule une copie en cours, par le bouton comme en fermant la fenêtre', async () => {
    choose.mockResolvedValue(destination('free'));
    let fail!: (error: unknown) => void;
    relocate.mockImplementation(() => new Promise((_, reject) => (fail = reject)));
    await open('copy');
    await click('Choisir le dossier…');
    await click('Copier le coffre');
    const { opId } = relocate.mock.calls[0][0];
    await click('Annuler');
    expect(cancelRelocate).toHaveBeenCalledWith(opId);
    expect(button('Annulation…').disabled).toBe(true);
    expect(onClose).not.toHaveBeenCalled();
    // Le cœur a retiré la copie partielle : la fenêtre revient au choix et le dit.
    inspect.mockResolvedValue(destination('free'));
    await act(async () => fail(new BackendError('cancelled')));
    expect(text()).toContain('Opération annulée');
    expect(button('Copier le coffre').disabled).toBe(false);

    // Fenêtre démontée pendant une copie : elle ne continue pas dans son dos.
    relocate.mockImplementation(() => new Promise(() => undefined));
    await click('Copier le coffre');
    const second = relocate.mock.calls[1][0].opId;
    expect(second).not.toBe(opId);
    unmount!();
    unmount = undefined;
    expect(cancelRelocate).toHaveBeenLastCalledWith(second);
  });

  it('affiche le refus du cœur (passage en cours, place libre) sans rien changer', async () => {
    choose.mockResolvedValue(destination('free'));
    inspect.mockResolvedValue(destination('free'));
    relocate.mockRejectedValue(new BackendError('syncBusy'));
    await open('move');
    await click('Choisir le dossier…');
    await click('Copier et relier cet appareil');
    expect(document.querySelector('[role="alert"]')!.textContent).toContain(
      'Une synchronisation est en cours',
    );
    expect(onDone).not.toHaveBeenCalled();
    // Le jeton reste valable : on peut réessayer sans rechoisir le dossier.
    expect(button('Copier et relier cet appareil').disabled).toBe(false);
  });

  it('coffre déplacé ailleurs : attend le coffre, puis demande la phrase si elle manque', async () => {
    choose.mockResolvedValue(destination('free', false));
    inspect.mockResolvedValue(destination('same-vault', false));
    relocate.mockResolvedValue(result({ files: 0, bytes: 0, sourceMissing: true }));
    await open('change', status({ unlocked: false }));
    await click('Choisir le dossier…');
    expect(text()).toContain('Pas de coffre ici pour le moment');
    expect(button('Relier cet appareil').disabled).toBe(true);
    await click('Vérifier à nouveau');
    expect(inspect).toHaveBeenCalledWith('jeton-1');
    expect(text()).toContain('Le coffre est verrouillé sur cet appareil');
    expect(button('Relier cet appareil').disabled).toBe(true);

    const field = document.querySelector<HTMLInputElement>('.sync-relocate input')!;
    const setValue = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
    await act(async () => {
      setValue.call(field, 'cheval correct agrafe');
      field.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await click('Relier cet appareil');
    expect(relocate.mock.calls[0][0]).toMatchObject({
      mode: 'relink',
      passphrase: 'cheval correct agrafe',
    });
    expect(text()).toContain('L’ancien dossier n’est plus accessible');
    // La phrase n'est gardée nulle part une fois partie.
    expect(document.querySelector('.sync-relocate input')).toBeNull();
  });
});

describe('l’ancien dossier', () => {
  const onChange = vi.fn();
  const notice = () =>
    show(<OldFolderNotice folder="/home/moi/OneDrive/Inkoi" onChange={onChange} />);

  beforeEach(() => onChange.mockReset());

  it('n’est supprimé qu’après confirmation', async () => {
    oldFolder.mockResolvedValue(status());
    await notice();
    expect(text()).toContain('/home/moi/OneDrive/Inkoi');
    await click('Supprimer l’ancien dossier');
    const asked = useConfirmations.getState().pending!;
    expect(asked.danger).toBe(true);
    expect(asked.message).toContain('/home/moi/OneDrive/Inkoi');
    await act(async () => answer(false));
    expect(oldFolder).not.toHaveBeenCalled();

    await click('Supprimer l’ancien dossier');
    await act(async () => answer(true));
    expect(oldFolder).toHaveBeenCalledWith('remove');
    expect(onChange).toHaveBeenCalledWith(status());
  });

  it('se garde sans confirmation, et n’est plus proposé', async () => {
    oldFolder.mockResolvedValue(status());
    await notice();
    await click('Le garder');
    expect(oldFolder).toHaveBeenCalledWith('forget');
    expect(useConfirmations.getState().pending).toBeNull();
    expect(onChange).toHaveBeenCalled();
  });

  it('dit le refus du cœur quand un autre appareil y écrit encore', async () => {
    oldFolder.mockRejectedValue(new BackendError('syncFolderAhead', '3'));
    await notice();
    await click('Supprimer l’ancien dossier');
    await act(async () => answer(true));
    expect(document.querySelector('[role="alert"]')!.textContent).toContain(
      'L’ancien dossier contient des fichiers que le nouveau n’a pas (3)',
    );
    expect(onChange).not.toHaveBeenCalled();
    expect(button('Supprimer l’ancien dossier').disabled).toBe(false);
  });
});
