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

vi.mock('@/lib/hooks', async (original) => ({
  ...(await original<typeof import('@/lib/hooks')>()),
  flushPendingSaves: vi.fn(),
}));

import { answer, useConfirmations } from '@/bestiaire/confirm';
import { backend } from '@/lib/backend';
import { BackendError } from '@/lib/backend/errors';
import { flushPendingSaves } from '@/lib/hooks';
import type {
  DestinationInfo,
  DestinationState,
  RelocateProgress,
  RelocateResult,
  SyncStatus,
} from '@/lib/sync';
import { useToasts } from '@/store/toasts';
import { useWorkspace } from '@/store/workspace';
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
  unreadable: 0,
  notDownloaded: 0,
  pendingPages: 0,
  journalDamaged: 0,
  healed: 0,
  journalGaps: 0,
  journalNewer: 0,
  republish: { pages: 0, docs: 0 },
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
  vi.mocked(flushPendingSaves).mockReset();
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
    // Coffre déjà là : complété depuis le dossier courant s'il se lit encore, sinon relié tel quel.
    expect(outcomeOf('move', destination('same-vault'))).toEqual({
      mode: 'relink',
      note: 'sameVaultComplete',
    });
    expect(outcomeOf('move', destination('same-vault', false))).toEqual({
      mode: 'relink',
      note: 'sameVault',
    });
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
    // Coffre resté à sa place : « Déplacer » est cité, sauf s'il est verrouillé (pas proposé).
    // Un dossier « occupé » est peut-être un coffre dont l'en-tête n'est pas encore arrivé.
    for (const state of ['free', 'occupied'] as const) {
      expect(outcomeOf('change', destination(state))).toEqual({
        mode: null,
        note: 'notHere',
        recheck: true,
      });
      expect(outcomeOf('change', destination(state), false).note).toBe('notYet');
      expect(outcomeOf('change', destination(state, false)).note).toBe('notYet');
    }
    expect(outcomeOf('change', destination('other-vault'))).toEqual({
      mode: null,
      note: 'otherVaultJoin',
    });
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

  it('complète le dossier qui contient déjà ce coffre, puis y relie l’appareil', async () => {
    choose.mockResolvedValue(destination('same-vault'));
    relocate.mockResolvedValue(result({ files: 0, bytes: 3_400_000, carried: 2 }));
    await open('move');
    await click('Choisir le dossier…');
    expect(text()).toContain('il sera complété depuis le dossier actuel');
    await click('Relier cet appareil');
    expect(relocate.mock.calls[0][0]).toMatchObject({ mode: 'relink', folderToken: 'jeton-1' });
    expect(text()).toContain('Cet appareil synchronise maintenant dans ce dossier.');
    expect(text()).toContain('2 fichiers que ce dossier n’avait pas');
    expect(text()).toContain('(3,4 Mo)');
    expect(text()).toContain('rien n’est à renvoyer');
  });

  it('dit ce qui sera renvoyé quand le dossier n’a pas tout', async () => {
    choose.mockResolvedValue(destination('same-vault', false));
    relocate.mockResolvedValue(
      result({
        files: 0,
        bytes: 0,
        sourceMissing: true,
        unreadable: 2,
        republish: { pages: 2, docs: 1 },
      }),
    );
    await open('change');
    await click('Choisir le dossier…');
    expect(text()).toContain('y renverra ce qui lui manquerait');
    await click('Relier cet appareil');
    expect(text()).toContain('L’ancien dossier n’est plus accessible');
    expect(text()).toContain('3 pages ou documents y seront renvoyés au prochain passage');
    expect(text()).toContain('2 fichiers de l’ancien dossier n’ont pas pu être lus');
    expect(text()).not.toContain('rien n’est à renvoyer');
  });

  it('relit les pages que le changement de dossier a modifiées', async () => {
    const refresh = vi.fn(() => Promise.resolve());
    const previous = useWorkspace.getState().refresh;
    useWorkspace.setState({ refresh });
    try {
      choose.mockResolvedValue(destination('same-vault'));
      // Le cœur annonce les pages changées dès qu'il les a lues, avant la fin de l'opération.
      relocate.mockImplementation((_request, _onProgress, onChanged) => {
        onChanged(['page-1']);
        return Promise.resolve(result({ files: 0, bytes: 0 }));
      });
      await open('change');
      await click('Choisir le dossier…');
      await click('Relier cet appareil');
      expect(refresh).toHaveBeenCalledTimes(1);
      expect(refresh).toHaveBeenCalledWith(['page-1']);
      // Ce qui était à l'écran est rangé dans la base avant que le cœur ne lise le journal.
      const flushed = vi.mocked(flushPendingSaves).mock.invocationCallOrder[0];
      expect(flushed).toBeLessThan(relocate.mock.invocationCallOrder[0]);

      // L'opération échoue après avoir lu le journal (destination débranchée) : les pages
      // changées sont relues quand même, et l'erreur est dite.
      refresh.mockClear();
      unmount!();
      document.body.replaceChildren();
      inspect.mockResolvedValue(destination('same-vault'));
      relocate.mockImplementation((_request, _onProgress, onChanged) => {
        onChanged(['page-2']);
        return Promise.reject(new BackendError('syncBusy'));
      });
      await open('change');
      await click('Choisir le dossier…');
      await click('Relier cet appareil');
      expect(refresh).toHaveBeenCalledWith(['page-2']);

      // Le rechargement lui-même échoue : c'est dit, sans masquer le reste.
      unmount!();
      document.body.replaceChildren();
      useToasts.setState({ toasts: [] });
      refresh.mockRejectedValueOnce(new Error('disque plein'));
      relocate.mockImplementation((_request, _onProgress, onChanged) => {
        onChanged(['page-3']);
        return Promise.resolve(result({ files: 0, bytes: 0 }));
      });
      await open('change');
      await click('Choisir le dossier…');
      await click('Relier cet appareil');
      expect(
        useToasts
          .getState()
          .toasts.map((toast) => toast.message)
          .join(' '),
      ).toContain('n’ont pas pu être rechargées');

      // Rien n'a changé ici : rien n'est relu.
      refresh.mockClear();
      unmount!();
      document.body.replaceChildren();
      relocate.mockResolvedValue(result({ files: 0, bytes: 0 }));
      await open('change');
      await click('Choisir le dossier…');
      await click('Relier cet appareil');
      expect(refresh).not.toHaveBeenCalled();
    } finally {
      useWorkspace.setState({ refresh: previous });
    }
  });

  it('dit les journaux de l’ancien dossier lus seulement en partie', async () => {
    choose.mockResolvedValue(destination('same-vault'));
    relocate.mockResolvedValue(
      result({ files: 0, bytes: 0, journalDamaged: 1, journalGaps: 2, journalNewer: 1 }),
    );
    await open('change');
    await click('Choisir le dossier…');
    await click('Relier cet appareil');
    expect(text()).toContain('1 fichier du journal du nouveau dossier est abîmé');
    expect(text()).toContain(
      '2 journaux de l’ancien dossier s’arrêtent devant un fichier manquant',
    );
    expect(text()).toContain(
      '1 journal de l’ancien dossier contient des modifications d’une version plus récente',
    );
  });

  it('dit les fichiers pas encore téléchargés et les pages qui les attendent (#662)', async () => {
    choose.mockResolvedValue(destination('same-vault'));
    relocate.mockResolvedValue(result({ files: 0, bytes: 0, notDownloaded: 5, pendingPages: 1 }));
    await open('change');
    await click('Choisir le dossier…');
    await click('Relier cet appareil');
    expect(text()).toContain(
      '5 fichiers du coffre ne sont pas encore sur cet appareil : Inkoi ne les a ni recopiés ni remplacés',
    );
    expect(text()).toContain(
      '1 page attend une version que ce dossier n’a pas encore fini de recevoir',
    );
    // Rien à dire quand tout est téléchargé.
    unmount!();
    document.body.replaceChildren();
    relocate.mockResolvedValue(result({ files: 0, bytes: 0 }));
    await open('change');
    await click('Choisir le dossier…');
    await click('Relier cet appareil');
    expect(text()).not.toContain('pas encore sur cet appareil');
    expect(text()).not.toContain('attend une version');
  });

  it('dit pourquoi un coffre pas entièrement téléchargé ne se déplace pas (#662)', async () => {
    choose.mockResolvedValue(destination('free'));
    inspect.mockResolvedValue(destination('free'));
    relocate.mockRejectedValue(new BackendError('syncNotDownloaded', '5'));
    await open('move');
    await click('Choisir le dossier…');
    await click('Copier et relier cet appareil');
    const alert = document.querySelector('[role="alert"]')!.textContent;
    expect(alert).toContain(
      'Le coffre n’est pas encore entièrement sur cet appareil (fichiers pas encore téléchargés : 5)',
    );
    expect(alert).toContain('il n’a pas été copié, rien n’a changé');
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

  it('changer de dossier : dit quoi faire quand ce coffre n’y est pas', async () => {
    for (const [state, message] of [
      ['free', 'utilisez « Déplacer le coffre… »'],
      ['occupied', 'utilisez « Déplacer le coffre… »'],
      ['other-vault', 'Pour le rejoindre, déconnectez d’abord cet appareil'],
    ] as const) {
      choose.mockResolvedValue(destination(state));
      await open('change');
      await click('Choisir le dossier…');
      expect(text()).toContain(message);
      expect(button('Relier cet appareil').disabled).toBe(true);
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
    // Sonde 5 : « mémoriser la clé » est proposé comme au déverrouillage, et transmis au cœur.
    const switches = document.querySelectorAll<HTMLElement>('.sync-relocate [role="switch"]');
    expect(switches).toHaveLength(1);
    expect(switches[0].getAttribute('aria-checked')).toBe('true');
    await click('Relier cet appareil');
    const request = relocate.mock.calls[0][0];
    expect(request.remember).toBe(true);
    expect(request).toMatchObject({
      mode: 'relink',
      passphrase: 'cheval correct agrafe',
      remember: true,
    });
    expect(text()).toContain('L’ancien dossier n’est plus accessible');
    // La phrase n'est gardée nulle part une fois partie.
    expect(document.querySelector('.sync-relocate input')).toBeNull();
  });
});

describe('mémoriser la clé', () => {
  it('se coupe, et n’est ni proposé ni envoyé quand le coffre est déjà ouvert', async () => {
    choose.mockResolvedValue(destination('same-vault', false));
    relocate.mockResolvedValue(result({ files: 0, bytes: 0 }));
    await show(
      <RelocateDialog
        intent="change"
        status={status({ unlocked: false })}
        onClose={onClose}
        onDone={onDone}
      />,
    );
    await click('Choisir le dossier…');
    const field = document.querySelector<HTMLInputElement>('.sync-relocate input')!;
    const setValue = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
    await act(async () => {
      setValue.call(field, 'cheval correct agrafe');
      field.dispatchEvent(new Event('input', { bubbles: true }));
    });
    const toggle = document.querySelector<HTMLElement>('.sync-relocate [role="switch"]')!;
    await act(async () => toggle.click());
    expect(toggle.getAttribute('aria-checked')).toBe('false');
    await click('Relier cet appareil');
    expect(relocate.mock.calls[0][0]).toMatchObject({ remember: false });

    unmount!();
    document.body.replaceChildren();
    relocate.mockClear();
    await show(
      <RelocateDialog intent="change" status={status()} onClose={onClose} onDone={onDone} />,
    );
    await click('Choisir le dossier…');
    expect(document.querySelector('.sync-relocate [role="switch"]')).toBeNull();
    await click('Relier cet appareil');
    const request = relocate.mock.calls[0][0];
    expect(request).not.toHaveProperty('passphrase');
    expect(request).not.toHaveProperty('remember');
  });
});

describe('l’ancien dossier', () => {
  const onChange = vi.fn();
  const notice = () =>
    show(<OldFolderNotice folder="/home/moi/OneDrive/Inkoi" onChange={onChange} />);

  beforeEach(() => onChange.mockReset());

  it('n’est supprimé qu’après confirmation', async () => {
    oldFolder.mockResolvedValue({ repaired: 0, status: status() });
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
    oldFolder.mockResolvedValue({ repaired: 0, status: status() });
    await notice();
    await click('Le garder');
    expect(oldFolder).toHaveBeenCalledWith('forget');
    expect(useConfirmations.getState().pending).toBeNull();
    expect(onChange).toHaveBeenCalled();
  });

  it('dit les pièces jointes réparées avant le retrait', async () => {
    oldFolder.mockResolvedValue({ repaired: 2, status: status() });
    await notice();
    await click('Supprimer l’ancien dossier');
    await act(async () => answer(true));
    expect(
      useToasts
        .getState()
        .toasts.map((toast) => toast.message)
        .join(' '),
    ).toContain('2 pièces jointes abîmées du nouveau dossier ont d’abord été réparées');
  });

  it('dit que des fichiers ne sont pas téléchargés, sans rien supprimer (#662)', async () => {
    oldFolder.mockRejectedValue(new BackendError('syncFolderNotDownloaded', '5'));
    await notice();
    await click('Supprimer l’ancien dossier');
    await act(async () => answer(true));
    const alert = document.querySelector('[role="alert"]')!.textContent;
    expect(alert).toContain(
      'dans l’ancien dossier ou dans le nouveau (fichiers pas encore téléchargés : 5)',
    );
    expect(alert).toContain('l’ancien dossier n’a pas été supprimé, rien n’a changé');
    expect(onChange).not.toHaveBeenCalled();
    expect(button('Supprimer l’ancien dossier').disabled).toBe(false);
  });

  it('dit le refus du cœur et donne une issue', async () => {
    oldFolder.mockRejectedValue(new BackendError('syncFolderAhead', '3'));
    await notice();
    await click('Supprimer l’ancien dossier');
    await act(async () => answer(true));
    const alert = document.querySelector('[role="alert"]')!.textContent;
    expect(alert).toContain(
      'L’ancien dossier contient des fichiers que le nouveau n’a pas, ou pas lisibles (3)',
    );
    // Le message donne une issue, sans rien supprimer.
    expect(alert).toContain('choisissez « Le garder » et supprimez le dossier à la main');
    expect(onChange).not.toHaveBeenCalled();
    expect(button('Supprimer l’ancien dossier').disabled).toBe(false);
  });
});
