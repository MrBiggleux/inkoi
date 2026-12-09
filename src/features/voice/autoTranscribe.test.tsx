// Transcription automatique des notes vocales : file, reprise, échecs, et pose de la transcription
// dans une page ouverte (vrai éditeur) comme fermée. Moteur de démonstration ; seuls le décodage
// du son (absent de jsdom) et le moteur de transcription sont simulés ici.
import type { Editor } from '@tiptap/core';
import { Plugin } from '@tiptap/pm/state';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PageView } from '@/app/PageView';
import { answer, useConfirmations } from '@/bestiaire/confirm';
import { RowContentEditor } from '@/features/database/RowContentEditor';
import { pageEditor } from '@/features/editor/activeEditor';
import { editorsOf, freezePage } from '@/features/editor/editorFreeze';
import { paragraph, settle } from '@/features/lighten/testEditors';
import { backend } from '@/lib/backend';
import { BackendError } from '@/lib/backend/errors';
import type { Transcript, TranscribeProgress } from '@/lib/transcribe';
import { useJournalLock } from '@/store/journalLock';
import { useWorkspace } from '@/store/workspace';
import { importAudioFiles } from './notes';

/** L'enregistreur, réduit à la fin d'un enregistrement. */
vi.mock('./VoiceRecorder', () => ({
  VoiceRecorder: ({ onDone }: { onDone: (file: object) => void }) => (
    <button
      className="test-record"
      onClick={() => onDone({ id: 'dit', name: 'dit.webm', mime: 'audio/webm', size: 10 })}
    />
  ),
}));
vi.mock('./decode', () => ({ attachmentPcm: vi.fn(async () => new Float32Array(16)) }));

const PREFS = 'inkoi.transcribe.auto';
const said = (text: string): Transcript => ({
  language: 'fr',
  segments: [{ start: 0, end: 1000, text }],
});
const sound = (id: string) => ({
  type: 'attachment',
  attrs: { id, name: `${id}.webm`, mime: 'audio/webm', size: 10 },
});

/** Transcriptions demandées au moteur de l'appareil, à finir une à une. */
interface Pending {
  opId: string;
  progress: (p: TranscribeProgress) => void;
  finish: (transcript: Transcript) => void;
  fail: (error: unknown) => void;
}
let runs: Pending[] = [];
let installed = true;

const auto = await import('./autoTranscribe');
const jobs = () => auto.useAutoTranscribe.getState().jobs;
const until = (check: () => unknown) => vi.waitFor(() => expect(check()).toBeTruthy(), 4000);
const started = (n: number) => until(() => runs.length >= n);

async function page(...content: unknown[]) {
  const { id } = await backend.createPage(
    { kind: 'document', parentId: null, title: 'Réunion', icon: null },
    null,
  );
  await backend.updatePage(id, { content: { type: 'doc', content } });
  useWorkspace.setState({ pages: await backend.listPages(), currentId: null, currentRowId: null });
  return id;
}
const blocks = async (id: string) =>
  ((await backend.getPage(id)).content as { content: { type: string; attrs?: object }[] }).content;
const types = async (id: string) => (await blocks(id)).map((b) => b.type);

beforeEach(() => {
  runs = [];
  installed = true;
  localStorage.clear();
  auto.useAutoTranscribe.setState({
    prefs: { enabled: true, model: 'base', language: 'fr' },
    jobs: [],
  });
  vi.spyOn(backend, 'transcribeModels').mockImplementation(async () => [
    { id: 'base', file: 'base.bin', size: 148_000_000, installed },
  ]);
  vi.spyOn(backend, 'transcribeRun').mockImplementation(
    ({ opId }, progress) =>
      new Promise((finish, fail) => runs.push({ opId, progress, finish, fail })),
  );
  vi.spyOn(backend, 'transcribeCancel').mockImplementation(async (opId) =>
    runs.find((run) => run.opId === opId)?.fail(new BackendError('cancelled')),
  );
  vi.spyOn(backend, 'aiTranscribe');
});
let cleanup = () => {};
afterEach(async () => {
  for (const job of jobs()) auto.forgetTranscription(job.attachmentId);
  await settle(0);
  cleanup();
  cleanup = () => {};
  // Le son ne quitte jamais l'appareil sans un clic, quoi qu'il arrive à la file.
  expect(backend.aiTranscribe).not.toHaveBeenCalled();
  vi.restoreAllMocks();
});

describe('file de transcription', () => {
  it('import de dictaphone : une note à la fois, chaque transcription sous son son', async () => {
    const before = new Set((await backend.listPages()).map((p) => p.id));
    const files = ['un', 'deux'].map(
      (name) => new File(['son'], `${name}.mp3`, { type: 'audio/mpeg' }),
    );
    await importAudioFiles(files, null);
    const made = (await backend.listPages()).filter((p) => !before.has(p.id));
    const id = (title: string) => made.find((p) => p.title === title)!.id;
    await started(1);
    expect(jobs().map((j) => j.state)).toEqual(['running', 'waiting']);
    runs[0].progress({ phase: 'transcribe', done: 40, total: 100 });
    expect(jobs()[0].percent).toBe(40);
    runs[0].finish(said('Premier'));
    await started(2);
    expect(await types(id('un'))).toEqual(['paragraph', 'attachment', 'transcript']);
    expect(await types(id('deux'))).toEqual(['paragraph', 'attachment']);
    runs[1].finish(said('Second'));
    await until(() => !jobs().length);
    expect((await blocks(id('deux'))).at(-1)?.attrs).toMatchObject(said('Second'));
  });

  it('note rapide : les sons de la page écrite par l’autre fenêtre', async () => {
    const id = await page(paragraph('Idée'), sound('rapide'));
    await auto.autoTranscribePage(id);
    await started(1);
    runs[0].finish(said('Idée dite'));
    await until(() => !jobs().length);
    expect(await types(id)).toEqual(['paragraph', 'attachment', 'transcript']);
  });

  it('annulée : le son reste, la suivante part', async () => {
    const id = await page(sound('a'), sound('b'));
    auto.autoTranscribe([
      { pageId: id, attachmentId: 'a' },
      { pageId: id, attachmentId: 'b' },
    ]);
    await started(1);
    auto.forgetTranscription('a');
    await started(2);
    expect(jobs().map((j) => j.attachmentId)).toEqual(['b']);
    expect(await types(id)).toEqual(['attachment', 'attachment']);
  });

  it('une transcription à la main passe devant : celle en cours reprend ensuite', async () => {
    const id = await page(sound('a'));
    auto.autoTranscribe([{ pageId: id, attachmentId: 'a' }]);
    await started(1);
    const { ready, release } = auto.holdAutoTranscription();
    await ready;
    expect(jobs()[0].state).toBe('waiting');
    await settle(30);
    expect(runs).toHaveLength(1);
    release();
    await started(2);
    runs[1].finish(said('Repris'));
    await until(() => !jobs().length);
    expect(await types(id)).toEqual(['attachment', 'transcript']);
  });
});

describe('page qui ne peut pas être écrite : la note attend, sans être transcrite pour rien', () => {
  it('entrée du journal verrouillé : reprise au déverrouillage, la suivante n’attend pas', async () => {
    const entry = await page(sound('secret'));
    await backend.updatePageMeta(entry, { appearance: { journal: { date: '2026-12-03' } } });
    const other = await page(sound('b'));
    await backend.journalEnable('phrase', 'fr');
    await useJournalLock.getState().load();
    await useJournalLock.getState().lock();
    const { attachmentPcm } = await import('./decode');
    vi.mocked(attachmentPcm).mockClear();
    auto.autoTranscribe([
      { pageId: entry, attachmentId: 'secret' },
      { pageId: other, attachmentId: 'b' },
    ]);
    await started(1);
    // Le son de l'entrée verrouillée n'est même pas lu.
    expect(vi.mocked(attachmentPcm).mock.calls).toEqual([['b']]);
    runs[0].finish(said('Autre'));
    await until(() => jobs().length === 1);
    expect(jobs()).toMatchObject([{ attachmentId: 'secret', state: 'waiting', starts: 0 }]);
    await settle(50);
    expect(runs).toHaveLength(1);

    await useJournalLock.getState().unlock('phrase');
    await started(2);
    runs[1].finish(said('Secret'));
    await until(() => !jobs().length);
    expect(await types(entry)).toEqual(['attachment', 'transcript']);
    await backend.journalDisable();
  });

  it('page qui attend son journal (#646) : la note attend, et part à la synchronisation', async () => {
    const id = await page(sound('a'));
    vi.spyOn(backend, 'updatePage').mockRejectedValueOnce(new BackendError('awaitingJournal', id));
    auto.autoTranscribe([{ pageId: id, attachmentId: 'a' }]);
    await started(1);
    runs[0].finish(said('Bonjour'));
    await until(() => jobs()[0]?.state === 'waiting');
    expect(await types(id)).toEqual(['attachment']);
    // La synchronisation qui apporte le journal relit la page : la note part, sans être
    // reconnue une seconde fois.
    await useWorkspace.getState().refresh([id]);
    await until(() => !jobs().length);
    expect(runs).toHaveLength(1);
    expect(await types(id)).toEqual(['attachment', 'transcript']);
  });

  it('déverrouillage pendant la lecture de la page : la note n’est pas oubliée', async () => {
    const id = await page(sound('a'));
    let refuse = (_: unknown) => {};
    vi.spyOn(backend, 'getPage').mockImplementationOnce(
      () => new Promise((_, reject) => (refuse = reject)),
    );
    auto.autoTranscribe([{ pageId: id, attachmentId: 'a' }]);
    await until(() => vi.mocked(backend.getPage).mock.calls.length);
    // Le journal s'ouvre (la liste des pages est relue), puis arrive la réponse d'avant.
    await useWorkspace.getState().refresh([]);
    refuse(new BackendError('journalLocked', id));
    await started(1);
  });

  it('déjà transcrite, son retiré ou page supprimée : elle sort de la file sans un mot', async () => {
    const done = { type: 'transcript', attrs: { attachmentId: 'a', ...said('Déjà') } };
    const id = await page(sound('a'), done);
    auto.autoTranscribe([
      { pageId: id, attachmentId: 'a' },
      { pageId: id, attachmentId: 'retire' },
      { pageId: 'supprimee', attachmentId: 'x' },
    ]);
    await until(() => !jobs().length);
    expect(runs).toHaveLength(0);
  });
});

describe('arrêt', () => {
  it('demandé avant que le moteur ne connaisse l’opération : il est redemandé', async () => {
    const id = await page(sound('a'));
    const cancel = vi.mocked(backend.transcribeCancel).mockResolvedValueOnce();
    auto.autoTranscribe([{ pageId: id, attachmentId: 'a' }]);
    await started(1);
    auto.forgetTranscription('a');
    await until(() => cancel.mock.calls.length >= 2);
  });

  it('retenue prise avant la lecture du son : il n’est pas lu pour rien', async () => {
    const id = await page(sound('a'));
    const { attachmentPcm } = await import('./decode');
    vi.mocked(attachmentPcm).mockClear();
    let answer = () => {};
    vi.mocked(backend.transcribeModels).mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          answer = () => resolve([{ id: 'base', file: 'base.bin', size: 1, installed: true }]);
        }),
    );
    auto.autoTranscribe([{ pageId: id, attachmentId: 'a' }]);
    await until(() => vi.mocked(backend.transcribeModels).mock.calls.length);
    const { ready, release } = auto.holdAutoTranscription();
    answer();
    await ready;
    expect(attachmentPcm).not.toHaveBeenCalled();
    release();
  });

  it('réglage désactivé : le moteur s’arrête, et la page reste comme elle est', async () => {
    const id = await page(sound('a'), sound('b'));
    // Arrêt lent : le moteur rend quand même son texte.
    vi.mocked(backend.transcribeCancel).mockResolvedValue();
    auto.autoTranscribe(['a', 'b'].map((attachmentId) => ({ pageId: id, attachmentId })));
    await started(1);
    await auto.setAutoPrefs({ enabled: false });
    expect(backend.transcribeCancel).toHaveBeenCalledWith(runs[0].opId);
    runs[0].finish(said('Trop tard'));
    await settle(50);
    expect(jobs()).toEqual([]);
    expect(runs).toHaveLength(1);
    expect(await types(id)).toEqual(['attachment', 'attachment']);
  });
});

describe('échecs : la note reste intacte, et son bloc dit pourquoi', () => {
  const failed = async () => {
    const id = await page(sound('a'));
    auto.autoTranscribe([{ pageId: id, attachmentId: 'a' }]);
    return id;
  };
  const reason = async (id: string) => {
    await until(() => jobs()[0]?.state === 'failed');
    expect(await types(id)).toEqual(['attachment']);
    return auto.failureText(jobs()[0].failure);
  };

  it('modèle absent : rien n’est téléchargé', async () => {
    installed = false;
    const download = vi.spyOn(backend, 'transcribeDownload');
    expect(await reason(await failed())).toContain('Modèle de transcription absent');
    expect(download).not.toHaveBeenCalled();
  });

  it('aucune parole, puis une erreur du moteur', async () => {
    const id = await failed();
    await started(1);
    runs[0].finish({ language: 'fr', segments: [] });
    expect(await reason(id)).toBe('Aucune parole reconnue dans ce son.');
    auto.forgetTranscription('a');
    auto.autoTranscribe([{ pageId: id, attachmentId: 'a' }]);
    await started(2);
    runs[1].fail(new BackendError('transcribeFailed'));
    expect(await reason(id)).toBe('La transcription a échoué');
  });

  it('page supprimée entre-temps : plus rien à dire', async () => {
    const id = await failed();
    await started(1);
    await backend.deletePage(id);
    runs[0].finish(said('Trop tard'));
    await until(() => !jobs().length);
  });
});

describe('page ouverte', () => {
  const editor = () => pageEditor() as Editor;
  async function open(id: string) {
    useWorkspace.setState({ currentId: id });
    // `main.main` : le focus rendu à la page y cherche sa surface de contenu (`app/focus.ts`).
    const main = document.body.appendChild(document.createElement('main'));
    main.className = 'main';
    const root = createRoot(main);
    cleanup = () => {
      act(() => root.unmount());
      main.remove();
    };
    await act(async () => root.render(<PageView />));
    for (let i = 0; i < 100 && !pageEditor()?.isInitialized; i++) await settle(20);
    await settle(750);
    return main;
  }

  it('un seul Annuler la retire, sans toucher à ce qui se tape au même moment', async () => {
    const id = await page(sound('a'), paragraph('Suite'));
    const main = await open(id);
    await act(async () => auto.autoTranscribe([{ pageId: id, attachmentId: 'a' }]));
    await act(() => started(1));
    await act(async () => runs[0].progress({ phase: 'transcribe', done: 60, total: 100 }));
    expect(main.querySelector('.auto-transcribe')?.textContent).toContain('60 %');

    const type = (text: string) => act(async () => void editor().commands.insertContent(text));
    await act(async () => void editor().commands.setTextSelection(editor().state.doc.content.size));
    await type(' avant');
    await act(async () => {
      runs[0].finish(said('Bonjour'));
      await until(() => !jobs().length);
    });
    await type(' après');
    const shape = () =>
      editor()
        .getJSON()
        .content!.map((b) => b.type);
    const text = () => editor().getText();
    expect(shape()).toEqual(['attachment', 'transcript', 'paragraph']);
    // Le curseur est resté dans le paragraphe en cours de frappe.
    expect(text()).toContain('Suite avant après');
    await act(async () => void editor().commands.undo());
    expect(text()).toContain('Suite avant');
    expect(text()).not.toContain('après');
    expect(shape()).toEqual(['attachment', 'transcript', 'paragraph']);
    await act(async () => void editor().commands.undo());
    expect(shape()).toEqual(['attachment', 'paragraph']);
    expect(text()).toContain('Suite avant');
  });

  it('fin d’un enregistrement : la transcription part d’elle-même, sous le son', async () => {
    const id = await page(paragraph('Avant'), {
      type: 'attachment',
      attrs: { record: true },
    });
    const main = await open(id);
    // `record` n'est jamais enregistré dans la page : l'éditeur l'a gardé de son contenu de départ.
    await act(async () => main.querySelector<HTMLButtonElement>('.test-record')!.click());
    await act(() => started(1));
    expect(jobs()).toMatchObject([{ pageId: id, attachmentId: 'dit' }]);
    await act(async () => {
      runs[0].finish(said('Dit'));
      await until(() => !jobs().length);
    });
    expect(
      editor()
        .getJSON()
        .content!.map((b) => b.type),
    ).toContain('transcript');
  });

  it('son rangé dans un encart de fichiers : la transcription va dessous', async () => {
    const id = await page({ type: 'fileBox', content: [sound('a')] }, paragraph('Suite'));
    await open(id);
    auto.autoTranscribe([{ pageId: id, attachmentId: 'a' }]);
    await act(() => started(1));
    await act(async () => {
      runs[0].finish(said('Rangé'));
      await until(() => !jobs().length);
    });
    expect(
      editor()
        .getJSON()
        .content!.map((b) => b.type),
    ).toEqual(['fileBox', 'transcript', 'paragraph']);
  });

  it('écriture refusée par l’éditeur : c’est un échec, pas une note transcrite', async () => {
    const id = await page(sound('a'));
    await open(id);
    act(() => {
      editor().registerPlugin(new Plugin({ filterTransaction: (tr) => !tr.docChanged }));
    });
    auto.autoTranscribe([{ pageId: id, attachmentId: 'a' }]);
    await act(() => started(1));
    await act(async () => {
      runs[0].finish(said('Refusé'));
      await until(() => jobs()[0]?.state === 'failed');
    });
    expect(auto.failureText(jobs()[0].failure)).toBe('La transcription a échoué');
  });

  it('en lecture seule : elle attend sans retarder les autres, et part au retour en écriture', async () => {
    const id = await page(sound('a'));
    const other = await page(sound('b'));
    await open(id);
    act(() => void editor().setEditable(false));
    auto.autoTranscribe([
      { pageId: id, attachmentId: 'a' },
      { pageId: other, attachmentId: 'b' },
    ]);
    await vi.waitFor(() => expect(runs).toHaveLength(1), 1000);
    expect(jobs()).toMatchObject([{ state: 'waiting', starts: 0 }, { state: 'running' }]);
    await act(async () => {
      runs[0].finish(said('Autre'));
      await until(() => jobs().length === 1);
    });
    // Comme l'IA qui rend la page après y avoir écrit : rien d'autre ne change.
    act(() => void editor().setEditable(true));
    await act(() => started(2));
  });

  it('passée en lecture seule entre-temps : le texte reconnu est gardé, pas recalculé', async () => {
    const id = await page(sound('a'), paragraph('Suite'));
    await open(id);
    auto.autoTranscribe([{ pageId: id, attachmentId: 'a' }]);
    await act(() => started(1));
    act(() => void editor().setEditable(false));
    await act(async () => runs[0].finish(said('Bonjour')));
    await until(() => jobs()[0]?.state === 'waiting');
    act(() => void editor().setEditable(true));
    await act(() => until(() => !jobs().length));
    expect(runs).toHaveLength(1);
    expect(editor().getJSON().content![1].type).toBe('transcript');
  });

  /** Le texte reconnu attend la fin d'un gel, sur une page passée en lecture seule entre-temps. */
  async function writingLate() {
    const id = await page(sound('a'), paragraph('Suite'));
    await open(id);
    auto.autoTranscribe([{ pageId: id, attachmentId: 'a' }]);
    await act(() => started(1));
    act(() => void editor().setEditable(false));
    const frozen = freezePage(id);
    await act(async () => runs[0].finish(said('Bonjour')));
    await until(() => jobs()[0]?.state === 'writing');
    return { id, thaw: () => act(async () => frozen.thaw()) };
  }

  it('journal verrouillé pendant l’écriture : le texte reconnu n’est pas gardé en mémoire', async () => {
    const { thaw } = await writingLate();
    act(() => useJournalLock.setState((s) => ({ generation: s.generation + 1 })));
    await thaw();
    await until(() => jobs()[0]?.state === 'waiting');
    act(() => void editor().setEditable(true));
    // Reconnu de nouveau : rien n'en restait.
    await act(() => started(2));
  });

  it('réglage désactivé pendant l’écriture : il ne reste rien de la note', async () => {
    const { id, thaw } = await writingLate();
    await auto.setAutoPrefs({ enabled: false });
    await thaw();
    await settle(30);
    await auto.setAutoPrefs({ enabled: true });
    act(() => void editor().setEditable(true));
    auto.autoTranscribe([{ pageId: id, attachmentId: 'a' }]);
    await act(() => started(2));
  });

  it('langue changée pendant l’attente : le texte est reconnu de nouveau', async () => {
    const { thaw } = await writingLate();
    await thaw();
    await until(() => jobs()[0]?.state === 'waiting');
    await auto.setAutoPrefs({ language: 'en' });
    act(() => void editor().setEditable(true));
    await act(() => started(2));
    expect(vi.mocked(backend.transcribeRun).mock.calls[1][0].language).toBe('en');
  });

  it('page déjà revenue à l’écriture quand on commence à l’attendre : signalé aussitôt', async () => {
    const id = await page(sound('a'));
    await open(id);
    const { whenWritable } = await import('./insertTranscript');
    const wake = vi.fn();
    whenWritable({ pageId: id, attachmentId: 'a' }, wake);
    await settle(0);
    expect(wake).toHaveBeenCalledTimes(1);
  });

  it('son rangé dans un encart : son bloc dit aussi où il en est', async () => {
    const id = await page({ type: 'fileBox', content: [sound('a')] }, paragraph('Suite'));
    const main = await open(id);
    await act(async () => auto.autoTranscribe([{ pageId: id, attachmentId: 'a' }]));
    await act(() => started(1));
    expect(main.querySelector('.file-box-item .auto-transcribe')).toBeTruthy();
  });

  it.each(['row', 'card'])(
    'son affiché en « %s » : même état, et son texte arrive dessous',
    async (layout) => {
      const note = { ...sound('a'), attrs: { ...sound('a').attrs, layout } };
      const id = await page(note, paragraph('Suite'));
      const main = await open(id);
      await act(async () => auto.autoTranscribe([{ pageId: id, attachmentId: 'a' }]));
      await act(() => started(1));
      expect(main.querySelector(`.layout-${layout} .auto-transcribe`)).toBeTruthy();
      await act(async () => {
        runs[0].finish(said('Bonjour'));
        await until(() => !jobs().length);
      });
      const shown = pageEditor()!.getJSON().content!;
      expect(shown.map((b) => b.type)).toEqual(['attachment', 'transcript', 'paragraph']);
      expect(shown[0].attrs!.layout).toBe(layout);
    },
  );

  it('un échec s’annonce dans une région déjà là, que les lecteurs d’écran suivent', async () => {
    const id = await page(sound('a'), paragraph('Suite'));
    const main = await open(id);
    const region = main.querySelector('.attachment [role=status]')!;
    expect(region.textContent).toBe('');
    await act(async () => auto.autoTranscribe([{ pageId: id, attachmentId: 'a' }]));
    await act(() => started(1));
    expect(region.textContent).toBe('Transcription en cours');
    await act(async () => runs[0].finish({ language: 'fr', segments: [] }));
    await act(() => until(() => jobs()[0]?.state === 'failed'));
    expect(main.querySelector('.attachment [role=status]')).toBe(region);
    expect(region.textContent).toContain('Aucune parole reconnue');
  });

  it('texte en train de rejoindre la page : plus rien à annuler, et le focus va au texte', async () => {
    const id = await page(sound('a'), paragraph('Suite'));
    const main = await open(id);
    await act(async () => auto.autoTranscribe([{ pageId: id, attachmentId: 'a' }]));
    await act(() => started(1));
    const cancel = () => main.querySelector<HTMLButtonElement>('.auto-transcribe button');
    act(() => cancel()!.focus());
    const frozen = freezePage(id);
    await act(async () => {
      runs[0].finish(said('Bonjour'));
      await settle(30);
    });
    expect(main.querySelector('.auto-transcribe')).toBeTruthy();
    expect(cancel()).toBeNull();
    // Quitter à ce moment-là n'est pas un arrêt brutal : le départ est rendu.
    expect(jobs()[0].starts).toBe(1);
    auto.holdAutoTranscription().release();
    expect(jobs()[0]).toMatchObject({ state: 'writing', starts: 0 });
    expect(document.activeElement).not.toBe(document.body);
    act(() => frozen.thaw());
    await act(() => until(() => !jobs().length));
    expect(document.activeElement).not.toBe(document.body);
  });

  it('fiche d’une ligne ouverte : la transcription entre dans son éditeur', async () => {
    const { id } = await backend.createPage(
      { kind: 'database', parentId: null, title: 'Base', icon: null },
      null,
    );
    await backend.updatePage(id, {
      content: {
        properties: [{ id: 't', name: 'Nom', type: 'title' }],
        rows: [{ id: 'r', cells: { t: 'Un' }, content: { type: 'doc', content: [sound('a')] } }],
        views: [{ id: 'v', name: 'Tout', type: 'table' }],
        activeViewId: 'v',
      },
    });
    useWorkspace.setState({ pages: await backend.listPages(), currentId: id });
    const main = document.body.appendChild(document.createElement('main'));
    const root = createRoot(main);
    cleanup = () => {
      act(() => root.unmount());
      main.remove();
    };
    await act(async () =>
      root.render(<RowContentEditor pageId={id} rowId="r" onPreview={() => {}} />),
    );
    await until(() => editorsOf(id, 'r').length);
    await settle(50);
    await act(async () => auto.autoTranscribe([{ pageId: id, rowId: 'r', attachmentId: 'a' }]));
    await act(() => started(1));
    await act(async () => {
      runs[0].finish(said('Fiche'));
      await until(() => !jobs().length);
    });
    const [row] = editorsOf(id, 'r');
    expect(row.getJSON().content!.map((b) => b.type)).toEqual(
      expect.arrayContaining(['attachment', 'transcript']),
    );
    await act(async () => void row.commands.undo());
    expect(row.getJSON().content!.map((b) => b.type)).not.toContain('transcript');
  });

  it('fermée pendant la transcription : le texte rejoint quand même la page', async () => {
    const id = await page(sound('a'), paragraph('Suite'));
    await open(id);
    await act(async () => auto.autoTranscribe([{ pageId: id, attachmentId: 'a' }]));
    await act(() => started(1));
    cleanup();
    cleanup = () => {};
    runs[0].finish(said('Bonjour'));
    await until(() => !jobs().length);
    expect(await types(id)).toEqual(['attachment', 'transcript', 'paragraph']);
  });
});

describe('réglage', () => {
  beforeEach(() => {
    installed = false;
    auto.useAutoTranscribe.setState({ prefs: { enabled: false, model: 'base', language: 'auto' } });
  });
  const prefs = () => auto.useAutoTranscribe.getState().prefs;

  it('modèle absent : son téléchargement est proposé, avec sa taille ; refusé, rien ne change', async () => {
    const download = vi.spyOn(backend, 'transcribeDownload');
    const done = auto.setAutoPrefs({ enabled: true });
    await until(() => useConfirmations.getState().pending);
    expect(useConfirmations.getState().pending?.confirmLabel).toMatch(/Télécharger \(14\d/);
    answer(false);
    await done;
    expect(prefs().enabled).toBe(false);
    expect(download).not.toHaveBeenCalled();
  });

  it('téléchargement accepté : activée ; échoué : toujours désactivée', async () => {
    const download = vi
      .spyOn(backend, 'transcribeDownload')
      .mockRejectedValueOnce(new BackendError('transcribeModelCorrupt'))
      .mockResolvedValueOnce();
    for (const enabled of [false, true]) {
      const done = auto.setAutoPrefs({ enabled: true });
      await until(() => useConfirmations.getState().pending);
      answer(true);
      await done;
      expect(prefs().enabled).toBe(enabled);
    }
    expect(download).toHaveBeenCalledTimes(2);
    expect(JSON.parse(localStorage.getItem(PREFS)!)).toMatchObject({ enabled: true });
  });

  it('deux clics rapides : une seule question, et une réponse suffit', async () => {
    const download = vi.spyOn(backend, 'transcribeDownload').mockResolvedValue();
    const done = [auto.setAutoPrefs({ enabled: true }), auto.setAutoPrefs({ enabled: true })];
    await until(() => useConfirmations.getState().pending);
    await settle(20);
    answer(true);
    await Promise.all(done);
    expect(useConfirmations.getState().pending).toBeNull();
    expect(download).toHaveBeenCalledTimes(1);
    expect(prefs().enabled).toBe(true);
  });
});
