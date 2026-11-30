// Tâches du contenu d'une ligne dans la vue Tâches (ADR 0021 §5, lot R1.4) : gardées quand la
// vue d'une base s'enregistre, cochées en réécrivant le contenu de la ligne (une fiche ouverte le
// relit sans rien perdre), ouvertes sur la case. Vraie fiche, moteur de démonstration.
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, describe, expect, it } from 'vitest';
import { RowContentEditor } from '@/features/database/RowContentEditor';
import type { DatabaseContent } from '@/features/database/model';
import { useActiveEditor } from '@/features/editor/activeEditor';
import { settle } from '@/features/lighten/testEditors';
import { backend } from '@/lib/backend';
import { openAgendaItem, toggleAgendaItem, useAgenda } from '@/store/agenda';
import { useSearchTarget } from '@/store/searchTarget';
import { useUiStore } from '@/store/ui';
import { useWorkspace } from '@/store/workspace';

const checkbox = (id: string, due: string, checked: boolean, text: string) => ({
  type: 'taskList',
  content: [
    {
      type: 'taskItem',
      attrs: { id, due, checked },
      content: [{ type: 'paragraph', content: [{ type: 'text', text }] }],
    },
  ],
});
const sheet = (...blocks: unknown[]) => ({ type: 'doc', content: blocks });

let cleanup = () => {};
afterEach(() => cleanup());

/** Une base : r1 datée par sa cellule, r2 dont le contenu porte une case à cocher datée. */
async function base() {
  const created = await backend.createPage(
    { kind: 'database', parentId: null, title: 'Jardin', icon: null },
    null,
  );
  const id = created.id;
  await backend.updatePage(id, {
    content: {
      properties: [
        { id: 't', name: 'Nom', type: 'title' },
        { id: 'd', name: 'Échéance', type: 'date' },
      ],
      rows: [
        { id: 'r1', cells: { t: 'Tailler', d: '2026-12-01' } },
        {
          id: 'r2',
          cells: { t: 'Potager' },
          content: sheet(checkbox('semis', '2026-12-03', false, 'Semer les radis')),
        },
      ],
      views: [{ id: 'v', name: 'Tout', type: 'table' }],
      activeViewId: 'v',
    },
  });
  useWorkspace.setState({ pages: await backend.listPages(), currentId: id });
  await useAgenda.getState().loadAll();
  const task = () => useAgenda.getState().items.find((i) => i.pageId === id && i.rowId === 'semis');
  return { id, task };
}

/** Ouvre la fiche de r2, comme le volet d'une ligne. */
async function openSheet(id: string) {
  const host = document.body.appendChild(document.createElement('div'));
  const root: Root = createRoot(host);
  cleanup = () => {
    act(() => root.unmount());
    host.remove();
  };
  await act(async () =>
    root.render(<RowContentEditor pageId={id} rowId="r2" onPreview={() => {}} />),
  );
  await settle(50);
  return () => useActiveEditor.getState().editor;
}

describe('tâches du contenu d’une ligne dans la vue Tâches', () => {
  it('portent leur ligne, et la vue d’une base enregistrée sans contenus les garde', async () => {
    const { id, task } = await base();
    expect(task()).toMatchObject({ sourceRow: 'r2', title: 'Semer les radis', done: false });
    const db = (await backend.getPage(id)).content as DatabaseContent;
    // Ce qu'envoie la vue d'une base : les lignes allégées, sans leur contenu.
    const light = { ...db, rows: db.rows.map(({ content: _content, ...row }) => row) };
    useAgenda.getState().updateDatabase(id, light);
    expect(task()).toBeDefined();
    // Une ligne retirée emporte ses tâches.
    useAgenda.getState().updateDatabase(id, { ...light, rows: light.rows.slice(0, 1) });
    expect(task()).toBeUndefined();
  });

  it('se cochent en réécrivant le contenu de la ligne', async () => {
    const { id, task } = await base();
    await toggleAgendaItem(task()!);
    expect(task()?.done).toBe(true);
    expect(JSON.stringify(await backend.getRowContent(id, 'r2'))).toContain('"checked":true');
    await toggleAgendaItem(task()!);
    expect(task()?.done).toBe(false);
  });

  it('une fiche ouverte se relit, et ce qui venait d’y être tapé n’est pas perdu', async () => {
    const { id, task } = await base();
    const editor = await openSheet(id);
    // Saisie de moins de 600 ms : l'enregistrement différé n'est pas encore parti.
    await act(async () => {
      editor()?.commands.insertContentAt(1, 'Note. ');
    });
    await act(async () => {
      await toggleAgendaItem(task()!);
    });
    await settle(50);
    const stored = JSON.stringify(await backend.getRowContent(id, 'r2'));
    const shown = JSON.stringify(editor()?.getJSON());
    for (const seen of [stored, shown]) {
      expect(seen).toContain('Note. ');
      expect(seen).toContain('"checked":true');
    }
    expect(task()?.done).toBe(true);
    // La fiche s'enregistre ensuite comme avant : la case reste cochée.
    await act(async () => {
      editor()?.commands.insertContentAt(1, 'Suite. ');
    });
    await settle(750);
    expect(JSON.stringify(await backend.getRowContent(id, 'r2'))).toContain('"checked":true');
  });

  it('s’ouvrent sur la case, dans la fiche de leur ligne', async () => {
    const { id, task } = await base();
    openAgendaItem(task()!);
    expect(useSearchTarget.getState().rowTarget).toEqual({
      pageId: id,
      rowId: 'r2',
      nodeId: 'semis',
    });
    expect(useUiStore.getState().openRow).toMatchObject({ pageId: id, rowId: 'r2' });
    const editor = await openSheet(id);
    const { $from } = editor()!.state.selection;
    const ancestors = Array.from({ length: $from.depth + 1 }, (_, depth) => $from.node(depth));
    expect(
      ancestors.some((node) => node.type.name === 'taskItem' && node.attrs.id === 'semis'),
    ).toBe(true);
    expect(useSearchTarget.getState().rowTarget).toBeNull();
  });
});
