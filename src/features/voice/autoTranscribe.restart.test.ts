// Transcription automatique d'un lancement de l'application à l'autre : le module est relu à chaque
// lancement, sa file et son réglage viennent alors de l'appareil.
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('./decode', () => ({ attachmentPcm: async () => new Float32Array(16) }));

const PREFS = 'inkoi.transcribe.auto';
const QUEUE = 'inkoi.transcribe.queue';
const tick = () => new Promise((resolve) => setTimeout(resolve, 20));
const saved = () => JSON.parse(localStorage.getItem(QUEUE) ?? '[]');

/** Un lancement : modèle installé, une transcription qui dure jusqu'à son arrêt. */
async function launch() {
  vi.resetModules();
  const { backend } = await import('@/lib/backend');
  const { BackendError } = await import('@/lib/backend/errors');
  // La page des notes, telle qu'enregistrée : les sons `a` et `b`, `fait` déjà transcrit.
  const block = (type: string, attrs: object) => ({ type, attrs });
  const content = [
    ...['a', 'b', 'fait'].map((id) => block('attachment', { id })),
    block('transcript', { attachmentId: 'fait', segments: [] }),
  ];
  vi.spyOn(backend, 'getPage').mockImplementation(async (id) => {
    if (id !== 'p') throw new BackendError('pageNotFound', id);
    return { id, kind: 'document', schema: 1, content: { type: 'doc', content } } as never;
  });
  let stop = (_: unknown) => {};
  vi.spyOn(backend, 'transcribeModels').mockResolvedValue([
    { id: 'base', file: 'base.bin', size: 1, installed: true },
  ]);
  const run = vi
    .spyOn(backend, 'transcribeRun')
    .mockImplementation(() => new Promise((_, reject) => (stop = reject)));
  vi.spyOn(backend, 'transcribeCancel').mockImplementation(async () => stop({ code: 'cancelled' }));
  const auto = await import('./autoTranscribe');
  return { auto, run, jobs: () => auto.useAutoTranscribe.getState().jobs };
}

beforeEach(() => localStorage.clear());

describe('transcription automatique et fermeture de l’application', () => {
  it('désactivée par défaut : rien ne part', async () => {
    const { auto, run, jobs } = await launch();
    expect(auto.useAutoTranscribe.getState().prefs.enabled).toBe(false);
    auto.autoTranscribe([{ pageId: 'p', attachmentId: 'a' }]);
    await tick();
    expect(jobs()).toEqual([]);
    expect(run).not.toHaveBeenCalled();
  });

  it('quittée en cours de transcription : elle reprend au lancement suivant', async () => {
    localStorage.setItem(PREFS, JSON.stringify({ enabled: true }));
    const first = await launch();
    first.auto.autoTranscribe([
      { pageId: 'p', attachmentId: 'a' },
      { pageId: 'p', attachmentId: 'b' },
    ]);
    await vi.waitFor(() => expect(first.run).toHaveBeenCalledTimes(1));
    first.auto.suspendAutoTranscription();
    await tick();
    // Quitter normalement ne compte pas comme un arrêt brutal, et rien d'autre ne part.
    expect(saved()).toMatchObject([
      { attachmentId: 'a', state: 'waiting', starts: 0 },
      { attachmentId: 'b', state: 'waiting', starts: 0 },
    ]);
    expect(first.run).toHaveBeenCalledTimes(1);

    const next = await launch();
    next.auto.resumeAutoTranscription();
    await vi.waitFor(() => expect(next.run).toHaveBeenCalledTimes(1));
    expect(next.jobs().map((job) => job.state)).toEqual(['running', 'waiting']);
  });

  it('arrêts brutaux répétés : elle n’est plus relancée, et le bloc le dit', async () => {
    localStorage.setItem(PREFS, JSON.stringify({ enabled: true }));
    let app = await launch();
    app.auto.autoTranscribe([{ pageId: 'p', attachmentId: 'a' }]);
    await vi.waitFor(() => expect(app.run).toHaveBeenCalledTimes(1));
    // Plantage : rien n'est prévenu. Une reprise, puis plus aucune.
    app = await launch();
    app.auto.resumeAutoTranscription();
    await vi.waitFor(() => expect(app.run).toHaveBeenCalledTimes(1));
    app = await launch();
    app.auto.resumeAutoTranscription();
    await tick();
    expect(app.run).not.toHaveBeenCalled();
    expect(app.jobs()).toMatchObject([{ state: 'failed', failure: 'interrupted' }]);
  });

  it('une note ajoutée avant la reprise ne fait pas oublier la file gardée', async () => {
    localStorage.setItem(PREFS, JSON.stringify({ enabled: true }));
    const job = { pageId: 'p', attachmentId: 'a', percent: null, starts: 0 };
    localStorage.setItem(QUEUE, JSON.stringify([{ ...job, state: 'waiting' }]));
    const { auto } = await launch();
    auto.autoTranscribe([{ pageId: 'p', attachmentId: 'b' }]);
    auto.resumeAutoTranscription();
    expect(saved().map((j: { attachmentId: string }) => j.attachmentId)).toEqual(['a', 'b']);
  });

  it('reprise : ce qui est transcrit ou n’existe plus sort de la file, échecs compris', async () => {
    localStorage.setItem(PREFS, JSON.stringify({ enabled: true }));
    const job = { pageId: 'p', state: 'failed', percent: null, starts: 1, failure: 'empty' };
    localStorage.setItem(
      QUEUE,
      JSON.stringify([
        // Coupée pendant son écriture, et déjà arrêtée une fois : son texte est là.
        { ...job, attachmentId: 'fait', state: 'running', starts: 2 },
        { ...job, attachmentId: 'retire' },
        { ...job, attachmentId: 'x', pageId: 'autre-dossier' },
        { ...job, attachmentId: 'b' },
      ]),
    );
    const { auto, jobs, run } = await launch();
    auto.resumeAutoTranscription();
    await vi.waitFor(() => expect(jobs().map((j) => j.attachmentId)).toEqual(['b']));
    expect(run).not.toHaveBeenCalled();
  });
});
