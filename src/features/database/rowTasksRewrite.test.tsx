// Tâches du contenu d'une ligne cochées depuis la vue Tâches (ADR 0021 §5) : relecture de la
// PR 511. Réécritures concurrentes d'une même base, tâche répétée, reprises épuisées, fiche déjà
// ouverte, double clic, ligne supprimée, ligne dupliquée, rappel. Vraie fiche, moteur de
// démonstration.
import type { JSONContent } from '@tiptap/core';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { RowContentEditor } from '@/features/database/RowContentEditor';
import { agendaItemKey, reminderKey } from '@/features/database/agenda';
import { useActiveEditor } from '@/features/editor/activeEditor';
import { isFrozen } from '@/features/editor/editorFreeze';
import { rewriteTimeout } from '@/features/database/rowRewrite';
import { settle } from '@/features/lighten/testEditors';
import { backend } from '@/lib/backend';
import {
  toggleOrReport,
  startReminderLoop,
  toggleAgendaItem,
  useAgenda,
  openAgendaItem,
} from '@/store/agenda';
import { useSearchTarget } from '@/store/searchTarget';
import { useToasts } from '@/store/toasts';
import { useUiStore } from '@/store/ui';
import { useWorkspace } from '@/store/workspace';

const taskItem = (id: string, text: string, extra: Record<string, unknown> = {}) => ({
  type: 'taskItem',
  attrs: { id, due: '2026-12-03', checked: false, ...extra },
  content: [{ type: 'paragraph', content: [{ type: 'text', text }] }],
});
const sheet = (...blocks: unknown[]) => ({ type: 'doc', content: blocks });
const list = (...items: unknown[]) => ({ type: 'taskList', content: items });
const para = (text: string) => ({ type: 'paragraph', content: [{ type: 'text', text }] });

const cleanups: (() => void)[] = [];
afterEach(() => {
  while (cleanups.length) cleanups.pop()!();
  vi.restoreAllMocks();
});

/** Base : r1 au contenu sans tâche, r2 dont le contenu porte des cases à cocher datées. */
async function base(items = [taskItem('semis', 'Semer les radis')]) {
  const created = await backend.createPage(
    { kind: 'database', parentId: null, title: 'Jardin', icon: null },
    null,
  );
  const id = created.id;
  await backend.updatePage(id, {
    content: {
      properties: [{ id: 't', name: 'Nom', type: 'title' }],
      rows: [
        { id: 'r1', cells: { t: 'Tailler' }, content: sheet(para('Notes de r1')) },
        { id: 'r2', cells: { t: 'Potager' }, content: sheet(list(...items)) },
      ],
      views: [{ id: 'v', name: 'Tout', type: 'table' }],
      activeViewId: 'v',
    },
  });
  useWorkspace.setState({ pages: await backend.listPages(), currentId: id });
  await useAgenda.getState().loadAll();
  const task = (taskId = 'semis') =>
    useAgenda.getState().items.find((i) => i.pageId === id && i.rowId === taskId);
  const stored = async () => JSON.stringify(await backend.getRowContent(id, 'r2'));
  return { id, task, stored };
}

/** Ouvre la fiche d'une ligne ; rend son éditeur. */
async function openSheet(id: string, rowId: string) {
  const host = document.body.appendChild(document.createElement('div'));
  const root: Root = createRoot(host);
  cleanups.push(() => {
    act(() => root.unmount());
    host.remove();
  });
  await act(async () =>
    root.render(<RowContentEditor pageId={id} rowId={rowId} onPreview={() => {}} />),
  );
  await settle(50);
  return useActiveEditor.getState().editor!;
}

describe('cocher une tâche de fiche depuis la vue Tâches', () => {
  it('trois cases de la même fiche cochées coup sur coup restent cochées (une file par base)', async () => {
    const { task, stored } = await base([
      taskItem('a', 'A'),
      taskItem('b', 'B'),
      taskItem('c', 'C'),
    ]);
    await act(async () => {
      await Promise.all(['a', 'b', 'c'].map((t) => toggleAgendaItem(task(t)!)));
    });
    expect((await stored()).match(/"checked":true/g)?.length).toBe(3);
    expect(['a', 'b', 'c'].every((t) => task(t)?.done)).toBe(true);
  });

  it('une tâche répétée n’avance qu’une fois, même si la fiche d’une autre ligne écrivait', async () => {
    const { id, task } = await base([taskItem('semis', 'Semer', { repeat: 'weekly' })]);
    const r1 = await openSheet(id, 'r1');
    await act(async () => {
      r1.commands.insertContentAt(1, 'Tapé. ');
    });
    await act(async () => {
      await toggleAgendaItem(task()!);
    });
    await settle(50);
    const content = (await backend.getRowContent(id, 'r2')) as {
      content: { content: { attrs: { due: string } }[] }[];
    };
    expect(content.content[0].content[0].attrs.due).toBe('2026-12-10');
    expect(JSON.stringify(await backend.getRowContent(id, 'r1'))).toContain('Tapé.');
  });

  it('reprises épuisées : ce qui est montré est ce qui est enregistré, et un échec le dit', async () => {
    const { id, task, stored } = await base();
    const editor = await openSheet(id, 'r2');
    const real = backend.getRowContent.bind(backend);
    let n = 0;
    vi.spyOn(backend, 'getRowContent').mockImplementation(async (...args) => {
      const out = await real(...args);
      // Une transaction programmée dans la fiche à chaque lecture : elle écrit par-dessus.
      if (!editor.isEditable && n < 10) {
        n++;
        editor.commands.insertContentAt(1, `x${n} `);
      }
      return out;
    });
    useToasts.setState({ toasts: [] });
    await act(async () => {
      await toggleOrReport(task()!);
    });
    await settle(800);
    const checked = (await stored()).includes('"checked":true');
    expect(task()?.done).toBe(checked);
    // Relecture de la PR 517 : la fiche a écrit par-dessus à chaque reprise ; l'échec est dit.
    expect(checked).toBe(false);
    expect(useToasts.getState().toasts.at(-1)?.message).toBe(
      'La tâche n’a pas été modifiée : la fiche de sa ligne enregistrait en même temps. Réessayez.',
    );
  });

  it('une fiche déjà ouverte sur la ligne : ouvrir la tâche y place la sélection', async () => {
    const { id, task } = await base();
    const editor = await openSheet(id, 'r2');
    await act(async () => {
      editor.commands.insertContentAt(0, para('Avant'));
      editor.commands.setTextSelection(2);
    });
    await act(async () => openAgendaItem(task()!));
    await settle(50);
    const { $from } = editor.state.selection;
    const ancestors = Array.from({ length: $from.depth + 1 }, (_, d) => $from.node(d));
    expect(ancestors.some((n) => n.type.name === 'taskItem' && n.attrs.id === 'semis')).toBe(true);
    expect(useSearchTarget.getState().rowTarget).toBeNull();
  });

  it('cocher puis décocher aussitôt : la case finit décochée', async () => {
    const { task, stored } = await base();
    await act(async () => {
      const first = toggleAgendaItem(task()!);
      const second = toggleAgendaItem(task()!);
      await Promise.all([first, second]);
    });
    expect((await stored()).includes('"checked":true')).toBe(false);
    expect(task()?.done).toBe(false);
  });

  it('échec de l’écriture : le gel est levé, la saisie retenue est enregistrée, la tâche revient', async () => {
    const { id, task, stored } = await base();
    const editor = await openSheet(id, 'r2');
    const real = backend.setRowContent.bind(backend);
    let fail = true;
    vi.spyOn(backend, 'setRowContent').mockImplementation(async (...args) => {
      if (fail) {
        fail = false;
        throw new Error('disque plein');
      }
      return real(...args);
    });
    await act(async () => {
      editor.commands.insertContentAt(1, 'Garde-moi. ');
    });
    let error: unknown = null;
    await act(async () => {
      await toggleAgendaItem(task()!).catch((e: unknown) => (error = e));
    });
    await settle(800);
    expect(String(error)).toBe('Error: disque plein');
    expect([isFrozen(id), editor.isEditable]).toEqual([false, true]);
    expect(await stored()).toContain('Garde-moi.');
    expect(task()?.done).toBe(false);
  });

  it('ligne supprimée entre-temps : un message, et la tâche quitte la vue Tâches', async () => {
    const { id, task } = await base();
    const item = task()!;
    const page = await backend.getPage(id);
    const content = page.content as { rows: { id: string }[] };
    await backend.updatePage(id, {
      content: { ...content, rows: content.rows.filter((r) => r.id !== 'r2') },
    });
    useToasts.setState({ toasts: [] });
    await act(async () => {
      await toggleOrReport(item);
    });
    expect(useToasts.getState().toasts.some((toast) => toast.kind === 'error')).toBe(true);
    expect(task()).toBeUndefined();
  });

  it('la fiche enregistrée refait les tâches de sa ligne dans la vue Tâches', async () => {
    const { id, task } = await base();
    const editor = await openSheet(id, 'r2');
    await act(async () => {
      editor.commands.insertContentAt(
        editor.state.doc.content.size,
        list(taskItem('arroser', 'Arroser')) as JSONContent,
      );
    });
    await settle(800);
    expect(task('arroser')).toMatchObject({ sourceRow: 'r2', title: 'Arroser' });
  });
});

describe('relecture de la PR 517', () => {
  it('une écriture qui ne finit jamais : la base est dégelée, l’échec dit, la suivante passe', async () => {
    const before = rewriteTimeout.ms;
    rewriteTimeout.ms = 200;
    cleanups.push(() => (rewriteTimeout.ms = before));
    const { id, task } = await base();
    await backend.setRowContent(id, 'r1', sheet(list(taskItem('taille', 'Tailler'))));
    await useAgenda.getState().loadAll();
    const real = backend.setRowContent.bind(backend);
    let first = true;
    vi.spyOn(backend, 'setRowContent').mockImplementation(async (...args) => {
      if (!first) return real(...args);
      first = false;
      return new Promise(() => {});
    });
    useToasts.setState({ toasts: [] });
    let finished = false;
    void toggleOrReport(task()!);
    void toggleOrReport(task('taille')!).then(() => (finished = true));
    await act(async () => {
      await settle(800);
    });
    expect({ finished, frozen: isFrozen(id), other: task('taille')?.done }).toEqual({
      finished: true,
      frozen: false,
      other: true,
    });
    expect(useToasts.getState().toasts.map((toast) => toast.message)).toContain(
      'La tâche n’a pas été modifiée : l’enregistrement ne répond pas. La fiche reste modifiable ; réessayez.',
    );
  });

  it('cocher puis décocher, la première réécriture reprise : l’ordre est gardé', async () => {
    const { id, task, stored } = await base();
    const editor = await openSheet(id, 'r2');
    const real = backend.getRowContent.bind(backend);
    let typed = false;
    vi.spyOn(backend, 'getRowContent').mockImplementation(async (...args) => {
      const out = await real(...args);
      // La fiche de la ligne écrit pendant la première réécriture : elle sera reprise, et la
      // seconde (décocher) ne doit pas passer entre deux de ses reprises.
      if (!editor.isEditable && !typed) {
        typed = true;
        editor.commands.insertContentAt(1, 'Tapé. ');
      }
      return out;
    });
    await act(async () => {
      await Promise.all([toggleOrReport(task()!), toggleOrReport(task()!)]);
    });
    await settle(800);
    expect((await stored()).includes('"checked":true')).toBe(false);
    expect(await stored()).toContain('Tapé.');
    expect(task()?.done).toBe(false);
  });

  it('la fiche d’une autre ligne qui enregistre pendant la réécriture ne la fait pas refaire', async () => {
    const { id, task } = await base();
    const r1 = await openSheet(id, 'r1');
    const writes: string[] = [];
    const real = backend.setRowContent.bind(backend);
    vi.spyOn(backend, 'setRowContent').mockImplementation(async (...args) => {
      writes.push(args[1]);
      return real(...args);
    });
    await act(async () => {
      r1.commands.insertContentAt(1, 'Tapé. ');
    });
    await act(async () => {
      await toggleAgendaItem(task()!);
    });
    await settle(800);
    expect(writes.filter((row) => row === 'r2')).toHaveLength(1);
    expect(writes).toContain('r1');
    expect(JSON.stringify(await backend.getRowContent(id, 'r1'))).toContain('Tapé.');
  });

  it('une tâche retirée de la fiche entre-temps : un message, rien n’est écrit', async () => {
    const { id, task } = await base();
    const item = task()!;
    await backend.setRowContent(id, 'r2', sheet(para('Plus de tâche')));
    const write = vi.spyOn(backend, 'setRowContent');
    useToasts.setState({ toasts: [] });
    await act(async () => {
      await toggleOrReport(item);
    });
    expect(write).not.toHaveBeenCalled();
    expect(useToasts.getState().toasts.at(-1)?.message).toBe(
      'Cette tâche n’est plus dans la fiche de sa ligne.',
    );
  });
});

describe('tâches de deux lignes au contenu copié', () => {
  it('ont des clés distinctes, et chacune son rappel', () => {
    const one = {
      pageId: 'b',
      rowId: 'semis',
      propertyId: 'task',
      date: '2026-12-03',
      reminder: '15',
      sourceRow: 'r1',
    };
    const copy = { ...one, sourceRow: 'r1-copie' };
    expect(agendaItemKey(one as never)).not.toBe(agendaItemKey(copy as never));
    expect(reminderKey(one as never)).not.toBe(reminderKey(copy as never));
    // Une tâche d'un document garde sa clé de rappel d'avant.
    const doc = { ...one, sourceRow: undefined };
    expect(reminderKey(doc as never)).toBe('b:semis:task:2026-12-03:15');
  });
});

describe('rappel d’une tâche de fiche', () => {
  it('« Ouvrir » mène à la fiche de la ligne, sur la case', async () => {
    let handler: ((notice: never) => void) | undefined;
    vi.spyOn(backend, 'onReminder').mockImplementation((h) => {
      handler = h as never;
      return () => {};
    });
    vi.spyOn(backend, 'configureReminders').mockResolvedValue(undefined);
    vi.spyOn(backend, 'getSetting').mockResolvedValue(null as never);
    const stop = startReminderLoop();
    cleanups.push(stop);
    useToasts.setState({ toasts: [] });
    handler!({
      pageId: 'base',
      title: 'Semer',
      body: 'Jardin',
      rowId: 'semis',
      sourceRow: 'r2',
    } as never);
    const toast = useToasts.getState().toasts.at(-1);
    expect(toast?.kind).toBe('reminder');
    act(() => toast?.action?.run());
    expect(useSearchTarget.getState().rowTarget).toEqual({
      pageId: 'base',
      rowId: 'r2',
      nodeId: 'semis',
    });
    expect(useUiStore.getState().openRow).toMatchObject({ pageId: 'base', rowId: 'r2' });
  });
});
