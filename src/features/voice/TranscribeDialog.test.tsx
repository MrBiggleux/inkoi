// Transcription à la main pendant une transcription automatique : elle passe devant, s'annule même
// pendant cette attente, et la file repart toujours.
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { settle } from '@/features/lighten/testEditors';
import { backend } from '@/lib/backend';
import { BackendError } from '@/lib/backend/errors';
import type { Transcript } from '@/lib/transcribe';
import { autoTranscribe, forgetTranscription, useAutoTranscribe } from './autoTranscribe';
import { TranscribeDialog } from './TranscribeDialog';

vi.mock('./decode', () => ({ attachmentPcm: async () => new Float32Array(16) }));

const said: Transcript = { language: 'fr', segments: [{ start: 0, end: 900, text: 'Bonjour' }] };
let runs: { finish: (t: Transcript) => void; fail: (e: unknown) => void }[] = [];
let close = () => {};
const onDone = vi.fn();

beforeEach(async () => {
  runs = [];
  onDone.mockClear();
  localStorage.clear();
  vi.spyOn(backend, 'transcribeModels').mockResolvedValue([
    { id: 'base', file: 'base.bin', size: 1, installed: true },
  ]);
  vi.spyOn(backend, 'transcribeRun').mockImplementation(
    () => new Promise((finish, fail) => runs.push({ finish, fail })),
  );
  // Un arrêt prend du temps : la transcription automatique ne rend la main que sur `fail`.
  vi.spyOn(backend, 'transcribeCancel').mockResolvedValue();
  useAutoTranscribe.setState({
    prefs: { enabled: true, model: 'base', language: 'fr' },
    jobs: [],
  });
  const { id } = await backend.createPage(
    { kind: 'document', parentId: null, title: 'Note', icon: null },
    null,
  );
  await backend.updatePage(id, {
    content: { type: 'doc', content: [{ type: 'attachment', attrs: { id: 'auto' } }] },
  });
  autoTranscribe([{ pageId: id, attachmentId: 'auto' }]);
  await vi.waitFor(() => expect(runs).toHaveLength(1));

  const host = document.body.appendChild(document.createElement('div'));
  const root = createRoot(host);
  close = () => {
    act(() => root.unmount());
    host.remove();
  };
  await act(async () =>
    root.render(
      <TranscribeDialog attachmentId="main" name="note" onClose={() => {}} onDone={onDone} />,
    ),
  );
  await settle(20);
});
afterEach(async () => {
  close();
  forgetTranscription('auto');
  runs.forEach((run) => run.fail(new BackendError('cancelled')));
  await settle(20);
  vi.restoreAllMocks();
});

const press = (label: string) =>
  act(async () =>
    [...document.querySelectorAll<HTMLButtonElement>('.modal-footer button, footer button')]
      .find((button) => button.textContent?.trim() === label)!
      .click(),
  );

it('annulée pendant l’attente de la file : rien ne part, et la file reprend', async () => {
  await press('Transcrire');
  await settle(20);
  expect(runs).toHaveLength(1);
  await press('Annuler');
  await act(async () => runs[0].fail(new BackendError('cancelled')));
  await settle(50);
  // La seule transcription repartie est l'automatique.
  expect(runs).toHaveLength(2);
  expect(useAutoTranscribe.getState().jobs).toMatchObject([
    { attachmentId: 'auto', state: 'running' },
  ]);
  await act(async () => runs[1].finish(said));
  await settle(20);
  expect(onDone).not.toHaveBeenCalled();
});

it('menée à bout : son texte est rendu, puis la file reprend', async () => {
  await press('Transcrire');
  await act(async () => runs[0].fail(new BackendError('cancelled')));
  await settle(20);
  expect(runs).toHaveLength(2);
  expect(useAutoTranscribe.getState().jobs[0].state).toBe('waiting');
  await act(async () => runs[1].finish(said));
  await settle(50);
  expect(onDone).toHaveBeenCalledWith(said);
  expect(runs).toHaveLength(3);
});
