// Relecture de la PR 517, point 4 : ce que cocher change à une tâche de fiche est calculé une
// fois, puis posé tel quel à chaque reprise de la réécriture. Une reprise peut relire ce qu'elle a
// déjà écrit (la fiche relue pendant qu'on y tapait) : une tâche répétée n'avance pas deux fois.
import { describe, expect, it, vi } from 'vitest';
import { backend } from '@/lib/backend';
import { toggleAgendaItem, useAgenda } from '@/store/agenda';

vi.mock('@/features/database/rowRewrite', async (original) => {
  const actual = await original<typeof import('@/features/database/rowRewrite')>();
  return {
    ...actual,
    // Deux reprises, la seconde sur ce que la première a écrit.
    rewriteRowContent: async (pageId: string, rowId: string, change: (c: unknown) => unknown) => {
      const once = change(await backend.getRowContent(pageId, rowId));
      const twice = change(once);
      await backend.setRowContent(pageId, rowId, twice);
      return twice;
    },
  };
});

describe('tâche répétée cochée, réécriture reprise', () => {
  it('n’avance que d’une échéance', async () => {
    const { id } = await backend.createPage(
      { kind: 'database', parentId: null, title: 'Jardin', icon: null },
      null,
    );
    const task = {
      type: 'taskItem',
      attrs: { id: 'semis', due: '2026-12-03', checked: false, repeat: 'weekly' },
      content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Semer' }] }],
    };
    await backend.updatePage(id, {
      content: {
        properties: [{ id: 't', name: 'Nom', type: 'title' }],
        rows: [
          {
            id: 'r2',
            cells: { t: 'Potager' },
            content: { type: 'doc', content: [{ type: 'taskList', content: [task] }] },
          },
        ],
        views: [{ id: 'v', name: 'Tout', type: 'table' }],
        activeViewId: 'v',
      },
    });
    await useAgenda.getState().loadAll();
    const item = useAgenda.getState().items.find((i) => i.pageId === id && i.rowId === 'semis')!;
    await toggleAgendaItem(item);
    expect(JSON.stringify(await backend.getRowContent(id, 'r2'))).toContain('"due":"2026-12-10"');
  });
});
