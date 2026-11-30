// « Alléger les pages » côté interface (ADR 0020 §4) : une page à la fois, son éditeur gelé le
// temps de la conversion, arrêt entre deux pages, et une page en échec n'arrête pas les autres.
import { Editor } from '@tiptap/core';
import StarterKit from '@tiptap/starter-kit';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const flush = vi.hoisted(() => vi.fn());
vi.mock('@/lib/hooks', async (original) => ({
  ...(await original<typeof import('@/lib/hooks')>()),
  flushPendingSaves: flush,
}));
vi.mock('@/lib/backend', async (original) => {
  const actual = await original<typeof import('@/lib/backend')>();
  return {
    ...actual,
    backend: { ...actual.backend, lightenPlan: vi.fn(), lightenPage: vi.fn() },
  };
});

import { answer, useConfirmations } from '@/bestiaire/confirm';
import { holdSave, trackEditor } from '@/features/editor/editorFreeze';
import { backend } from '@/lib/backend';
import type { LightenedPage } from '@/lib/types';
import { useWorkspace } from '@/store/workspace';
import { lightenPages, stopLighten, useLighten } from './lighten';

const plan = vi.mocked(backend.lightenPlan);
/** Pages à faire quand l'action cherche elle-même (`null`) ; la place ne manque pas. */
const candidates = {
  mockResolvedValueOnce: (pages: string[]) =>
    plan.mockResolvedValueOnce({ pages, bytes: 0, budgetLeft: 1_000_000_000 }),
};
const convert = vi.mocked(backend.lightenPage);

const page = (id: string, patch: Partial<LightenedPage> = {}): LightenedPage => ({
  id,
  title: `Page ${id}`,
  images: 2,
  files: 2,
  kept: [],
  metadataKept: [],
  before: 3_000_000,
  after: 1_000,
  evicted: 0,
  skipped: null,
  ...patch,
});

// Chaque éditeur est détruit après son test (minuteur de l'observateur DOM de ProseMirror).
const editors: Editor[] = [];
const editor = () => {
  const created = new Editor({ extensions: [StarterKit], content: '<p>Texte</p>' });
  editors.push(created);
  return created;
};

let refresh: ReturnType<typeof vi.spyOn>;

beforeEach(() => {
  flush.mockReset();
  plan.mockReset();
  plan.mockImplementation(async (ids) => ({
    pages: ids ?? [],
    bytes: 0,
    budgetLeft: 1_000_000_000,
  }));
  convert.mockReset();
  convert.mockImplementation(async (id) => page(id));
  refresh = vi.spyOn(useWorkspace.getState(), 'refresh').mockResolvedValue();
  useLighten.setState({ run: null, report: null });
  useConfirmations.setState({ pending: null, shown: null });
});
afterEach(() => {
  refresh.mockRestore();
  editors.splice(0).forEach((e) => e.destroy());
});

describe('alléger les pages', () => {
  it('gèle l’éditeur de la page pendant sa conversion, après avoir enregistré ce qui restait', async () => {
    const open = editor();
    const untrack = trackEditor('a', open, { replaced: true });
    const log: string[] = [];
    flush.mockImplementation(() => log.push(`enregistre (éditable : ${open.isEditable})`));
    convert.mockImplementation(async (id) => {
      log.push(`convertit ${id} (éditable : ${open.isEditable})`);
      return page(id);
    });
    const revision = () => useWorkspace.getState().revisions.a ?? 0;
    const before = revision();

    const report = await lightenPages(['a']);

    // Ce qui restait à l'écran part d'abord, puis la page est gelée dans le même tour : la
    // conversion se fait sur un éditeur en lecture seule. À la fin du gel, les enregistrements
    // différés pas encore partis sont déclenchés, pour être retenus comme les autres.
    expect(log).toEqual([
      'enregistre (éditable : true)',
      'convertit a (éditable : false)',
      'enregistre (éditable : false)',
    ]);
    // Page réécrite : cet éditeur reste gelé, la révision de la page le remplace par un neuf.
    expect(open.isEditable).toBe(false);
    expect(revision()).toBe(before + 1);
    expect(report).toMatchObject({ pages: 1, images: 2, before: 3_000_000, after: 1_000 });
    untrack();
  });

  it('rend la saisie à l’éditeur d’une page qui n’avait rien à sortir, sans la recharger', async () => {
    const open = editor();
    const untrack = trackEditor('a', open);
    convert.mockImplementation(async (id) => {
      expect(open.isEditable).toBe(false);
      return page(id, { images: 0, files: 0, before: 0, after: 0 });
    });
    const revision = useWorkspace.getState().revisions.a ?? 0;
    const report = await lightenPages(['a']);
    expect(open.isEditable).toBe(true);
    expect(refresh).not.toHaveBeenCalled();
    expect(useWorkspace.getState().revisions.a ?? 0).toBe(revision);
    expect(report).toMatchObject({ pages: 0, images: 0 });
    untrack();
  });

  it('la fiche ouverte d’une ligne attend son écriture, puis relit son contenu', async () => {
    const sheet = editor();
    const log: string[] = [];
    let written = false;
    const untrack = trackEditor('base', sheet, {
      settle: async () => {
        await Promise.resolve();
        written = true;
      },
      reload: async () => {
        log.push(`relit (éditable : ${sheet.isEditable})`);
      },
    });
    convert.mockImplementation(async (id) => {
      log.push(`convertit (écriture finie : ${written})`);
      return page(id, { images: 1 });
    });
    await lightenPages(['base']);
    expect(log).toEqual(['convertit (écriture finie : true)', 'relit (éditable : false)']);
    expect(sheet.isEditable).toBe(true);
    untrack();
  });

  it('s’arrête entre deux pages, et reprend là où le passage s’est arrêté', async () => {
    candidates.mockResolvedValueOnce(['a', 'b', 'c']);
    convert.mockImplementation(async (id) => {
      // Interrompu pendant la première page : elle finit, les suivantes restent.
      if (id === 'a') stopLighten();
      return page(id);
    });
    const first = await lightenPages(null);
    expect(convert.mock.calls.map(([id]) => id)).toEqual(['a']);
    expect(first).toMatchObject({ pages: 1, remaining: 2 });
    expect(useLighten.getState()).toMatchObject({ run: null, report: { remaining: 2 } });

    // Relancée : le cœur ne propose plus que les pages qui restent.
    candidates.mockResolvedValueOnce(['b', 'c']);
    convert.mockImplementation(async (id) => page(id));
    const second = await lightenPages(null);
    expect(convert.mock.calls.map(([id]) => id)).toEqual(['a', 'b', 'c']);
    expect(second).toMatchObject({ pages: 2, remaining: 0 });
  });

  it('une page en échec reste comme elle était et n’arrête pas les suivantes', async () => {
    const open = editor();
    const untrack = trackEditor('b', open);
    candidates.mockResolvedValueOnce(['a', 'b', 'c']);
    convert.mockImplementation(async (id) => {
      if (id === 'b') throw new Error('disque plein');
      return page(id);
    });
    const revision = useWorkspace.getState().revisions.b ?? 0;
    const report = await lightenPages(null);
    expect(report).toMatchObject({ pages: 2, images: 4 });
    expect(report?.failed).toHaveLength(1);
    // Rien n'a été réécrit : son éditeur reprend la saisie, et la page n'est pas rechargée.
    expect(open.isEditable).toBe(true);
    expect(useWorkspace.getState().revisions.b ?? 0).toBe(revision);
    untrack();
  });

  it('dit ce qui est resté : images illisibles, métadonnées gardées, pages en lecture seule', async () => {
    candidates.mockResolvedValueOnce(['a', 'b', 'c']);
    convert
      .mockResolvedValueOnce(page('a', { images: 1, kept: ['Cassée'], metadataKept: ['Scan'] }))
      .mockResolvedValueOnce(page('b', { images: 0, skipped: 'readOnly' }))
      .mockResolvedValueOnce(page('c', { images: 0, skipped: 'journal' }));
    const report = await lightenPages(null);
    expect(report).toMatchObject({
      pages: 1,
      images: 1,
      kept: [{ title: 'Page a', alt: 'Cassée' }],
      metadataKept: [{ title: 'Page a', alt: 'Scan' }],
      readOnly: 1,
      failed: [],
    });
  });

  it('une base allégée garde sa grille : sa révision ne change pas, ses fiches sont relues', async () => {
    useWorkspace.setState({
      pages: [{ id: 'base', kind: 'database', title: 'Chantiers' } as never],
    });
    const sheet = editor();
    let reloaded = 0;
    const untrack = trackEditor('base', sheet, { reload: async () => void reloaded++ });
    const revision = useWorkspace.getState().revisions.base ?? 0;
    await lightenPages(['base']);
    // Une cellule modifiée pendant la conversion ne part donc pas en « saisie périmée ».
    expect(useWorkspace.getState().revisions.base ?? 0).toBe(revision);
    expect(reloaded).toBe(1);
    untrack();
    useWorkspace.setState({ pages: [] });
  });

  it('la liste des pages qui ne se relit pas ne défait rien et ne laisse rien de gelé', async () => {
    const sheet = editor();
    const untrack = trackEditor('a', sheet, { reload: async () => {} });
    refresh.mockRejectedValue(new Error('hors ligne'));
    const report = await lightenPages(['a']);
    expect(report).toMatchObject({ pages: 1, images: 2, failed: [] });
    expect(sheet.isEditable).toBe(true);
    untrack();
  });

  it('une fiche modifiée pendant la conversion garde sa saisie, et sa base est reconvertie', async () => {
    const sheet = editor();
    const untrack = trackEditor('base', sheet, { reload: async () => {} });
    const sent: string[] = [];
    convert.mockImplementation(async (id) => {
      // Premier passage seulement : la fiche enregistre pendant le gel (contenu sans fusion).
      if (convert.mock.calls.length === 1)
        holdSave('base', (outcome) => sent.push(outcome), { redo: true });
      return page(id, { images: 1, kept: convert.mock.calls.length === 2 ? ['Cassée'] : [] });
    });
    const report = await lightenPages(['base']);
    expect(sent).toEqual(['rewritten']);
    expect(convert).toHaveBeenCalledTimes(2);
    // Une page, comptée une fois ; les restes sont ceux du second passage.
    expect(report).toMatchObject({ pages: 1, images: 1, busy: [] });
    expect(report?.kept).toEqual([{ title: 'Page base', alt: 'Cassée' }]);
    untrack();
  });

  it('modifiée à chaque passage : la page est dite, à relancer, sans boucle', async () => {
    convert.mockImplementation(async (id) => {
      holdSave('base', () => {}, { redo: true });
      return page(id, { images: 1 });
    });
    const report = await lightenPages(['base']);
    expect(convert).toHaveBeenCalledTimes(2);
    expect(report?.busy).toEqual(['Page base']);
  });

  it('place suffisante dans le budget des versions : aucune question', async () => {
    plan.mockResolvedValueOnce({ pages: ['a'], bytes: 4_000_000, budgetLeft: 4_000_000 });
    const report = await lightenPages(null);
    expect(useConfirmations.getState().pending).toBeNull();
    expect(report).toMatchObject({ pages: 1, evicted: 0 });
  });

  it('place qui manque : l’action le dit avant de commencer, et ne fait rien sans accord', async () => {
    plan.mockResolvedValueOnce({ pages: ['a', 'b'], bytes: 60_000_000, budgetLeft: 4_500_000 });
    const running = lightenPages(null);
    await vi.waitFor(() => expect(useConfirmations.getState().pending).not.toBeNull());
    const asked = useConfirmations.getState().pending;
    expect(asked?.title).toBe('La place manque pour les versions');
    // Les deux tailles, dans les unités de la carte « Historique des versions ».
    expect(asked?.message).toMatch(/jusqu’à 60\sMo/);
    expect(asked?.message).toMatch(/il reste 4,5\sMo/);
    expect(asked?.confirmLabel).toBe('Alléger quand même');
    expect(convert).not.toHaveBeenCalled();
    answer(false);
    expect(await running).toBeNull();
    expect(convert).not.toHaveBeenCalled();
    expect(flush).not.toHaveBeenCalled();
    // Ni passage en cours, ni compte rendu d'un passage qui n'a pas eu lieu.
    expect(useLighten.getState()).toEqual({ run: null, report: null });
  });

  it('place qui manque, accord donné : le compte rendu dit combien de versions d’avant sont parties', async () => {
    plan.mockResolvedValueOnce({ pages: ['a', 'b', 'c'], bytes: 60_000_000, budgetLeft: 0 });
    convert
      .mockResolvedValueOnce(page('a'))
      .mockResolvedValueOnce(page('b', { evicted: 1 }))
      .mockResolvedValueOnce(page('c', { evicted: 2 }));
    const running = lightenPages(null);
    await vi.waitFor(() => expect(useConfirmations.getState().pending).not.toBeNull());
    answer(true);
    expect(await running).toMatchObject({ pages: 3, evicted: 3 });
    expect(useLighten.getState().report).toMatchObject({ evicted: 3 });
  });

  it('une page seule (avis de page lourde) : même question si la place manque', async () => {
    plan.mockResolvedValueOnce({ pages: ['a'], bytes: 22_000_000, budgetLeft: 1_000_000 });
    const running = lightenPages(['a']);
    await vi.waitFor(() => expect(useConfirmations.getState().pending).not.toBeNull());
    expect(plan).toHaveBeenCalledWith(['a']);
    answer(true);
    expect(await running).toMatchObject({ pages: 1 });
  });

  it('un seul passage à la fois', async () => {
    let release = () => {};
    convert.mockImplementation(
      (id) => new Promise((resolve) => (release = () => resolve(page(id)))),
    );
    const running = lightenPages(['a']);
    await vi.waitFor(() => expect(convert).toHaveBeenCalled());
    expect(useLighten.getState().run).toMatchObject({ done: 0, total: 1 });
    expect(await lightenPages(['b'])).toBeNull();
    release();
    await running;
    // Une page seule (avis dans la page) : pas de compte rendu laissé dans les Réglages.
    expect(useLighten.getState()).toEqual({ run: null, report: null });
  });
});
