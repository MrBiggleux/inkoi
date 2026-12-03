// Réglage « Transcrire automatiquement » : le focus ne se perd pas pendant un téléchargement
// (docs/UI.md §4), et un modèle retiré se dit.
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { answer, useConfirmations } from '@/bestiaire/confirm';
import { settle } from '@/features/lighten/testEditors';
import { useAutoTranscribe } from '@/features/voice/autoTranscribe';
import { backend } from '@/lib/backend';
import { BackendError } from '@/lib/backend/errors';
import { VoiceSettings } from './VoiceSettings';

let installed = false;
let end: undefined | { done: () => void; fail: (error: unknown) => void };
let host: HTMLElement;
let close = () => {};
const toggle = () => host.querySelector<HTMLButtonElement>('[role=switch]')!;
const cancel = () => host.querySelector<HTMLButtonElement>('.auto-transcribe button');

async function show(enabled: boolean) {
  useAutoTranscribe.setState({ prefs: { enabled, model: 'base', language: 'fr' }, jobs: [] });
  host = document.body.appendChild(document.createElement('div'));
  const root = createRoot(host);
  close = () => {
    act(() => root.unmount());
    host.remove();
  };
  await act(async () => root.render(<VoiceSettings />));
  await settle(10);
}

beforeEach(() => {
  installed = false;
  vi.spyOn(backend, 'transcribeModels').mockImplementation(async () => [
    { id: 'tiny', file: 'tiny.bin', size: 78_000_000, installed: true },
    { id: 'base', file: 'base.bin', size: 148_000_000, installed },
  ]);
  vi.spyOn(backend, 'transcribeDownload').mockImplementation(
    () => new Promise((done, fail) => (end = { done, fail })),
  );
  vi.spyOn(backend, 'transcribeCancel').mockImplementation(async () =>
    end?.fail(new BackendError('cancelled')),
  );
});
afterEach(async () => {
  // Un téléchargement laissé en cours bloquerait le réglage de l'essai suivant.
  end?.fail(new BackendError('cancelled'));
  await settle(10);
  close();
  vi.restoreAllMocks();
});

async function accept() {
  await act(async () => {
    toggle().focus();
    toggle().click();
  });
  await vi.waitFor(() => expect(useConfirmations.getState().pending).toBeTruthy());
  await act(async () => answer(true));
  await settle(10);
}

it('téléchargement fini : le focus est resté sur l’interrupteur, désormais activé', async () => {
  await show(false);
  await accept();
  expect(cancel()).toBeTruthy();
  // Un navigateur retire le focus d'un bouton désactivé ; jsdom, non.
  expect(toggle().disabled).toBe(false);
  installed = true;
  await act(async () => end!.done());
  await settle(10);
  expect(document.activeElement).toBe(toggle());
  expect(toggle().getAttribute('aria-checked')).toBe('true');
});

it('téléchargement annulé au clavier : le focus revient à l’interrupteur', async () => {
  await show(false);
  await accept();
  await act(async () => {
    cancel()!.focus();
    cancel()!.click();
  });
  await settle(10);
  expect(cancel()).toBeNull();
  expect(document.activeElement).toBe(toggle());
  expect(toggle().getAttribute('aria-checked')).toBe('false');
});

it('modèle retiré après l’activation : c’est dit, et il se retélécharge d’ici', async () => {
  await show(true);
  expect(host.textContent).toContain('n’est plus installé');
  const again = [...host.querySelectorAll('button')].find((b) =>
    b.textContent?.includes('Télécharger'),
  )!;
  await act(async () => {
    again.focus();
    again.click();
  });
  await vi.waitFor(() => expect(useConfirmations.getState().pending).toBeTruthy());
  await act(async () => answer(true));
  await settle(10);
  // Sa ligne a laissé la place au téléchargement : le focus n'est pas retombé sur `<body>`.
  expect(again.isConnected).toBe(false);
  expect(cancel()).toBeTruthy();
  expect(document.activeElement).toBe(toggle());

  // Un autre modèle ne se choisit pas pendant ce temps : la liste le montre au lieu de l'ignorer.
  await act(async () => host.querySelector<HTMLButtonElement>('.setting-select')!.click());
  const options = [...document.querySelectorAll('[role=option]')];
  expect(options.map((o) => o.getAttribute('aria-disabled') === 'true')).toEqual([true, false]);
});

it('autre modèle choisi dans la liste : pendant son téléchargement, c’est lui qu’elle montre', async () => {
  await show(true);
  act(() =>
    useAutoTranscribe.setState({ prefs: { enabled: true, model: 'tiny', language: 'fr' } }),
  );
  const list = () => host.querySelector<HTMLButtonElement>('.setting-select')!;
  const options = () => [...document.querySelectorAll<HTMLElement>('[role=option]')];
  await act(async () => list().click());
  await act(async () => options()[1].click());
  await vi.waitFor(() => expect(useConfirmations.getState().pending).toBeTruthy());
  await act(async () => answer(true));
  await settle(10);
  expect(list().textContent).toContain('Équilibré');
  await act(async () => end!.fail(new BackendError('cancelled')));
  await settle(10);
  expect(list().textContent).toContain('Rapide');
});
