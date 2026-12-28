import { describe, expect, it, vi } from 'vitest';
import type { Page } from '@/lib/types';
import { docToMarkdown } from './markdown';

const dashboardRun = vi.fn(async (widgets: { id: string; query: { pageId: string } }[]) =>
  widgets.map(({ id, query }) =>
    query.pageId === 'absente'
      ? { id, error: 'pageNotFound' }
      : {
          id,
          count: 3,
          grouped: { id: 's', name: 'Statut', kind: 'select' },
          groups: [
            { key: 'a', label: 'À faire', count: 2, value: 2 },
            { key: 'f', label: 'Fait', count: 1, value: 1 },
          ],
        },
  ),
);
vi.mock('@/lib/backend', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/backend')>()),
  backend: { dashboardRun },
}));
const { withDatabaseCharts } = await import('./databaseCharts');
const { exportPage } = await import('./index');
const { printableHtml } = await import('./print');

const chart = (pageId: string | null) => ({
  type: 'databaseChart',
  attrs: { pageId, groupBy: 's', op: 'count' },
});
const page = (content: unknown[]) =>
  ({ id: 'p', kind: 'document', title: '', content: { type: 'doc', content } }) as unknown as Page;

describe('graphiques de base à l’export (#21)', () => {
  it('donne les chiffres en tableau, en une seule demande au cœur', async () => {
    const out = await withDatabaseCharts(page([chart('b'), chart('absente'), chart(null)]));
    expect(dashboardRun).toHaveBeenCalledTimes(1);
    const md = docToMarkdown('Rapport', out.content);
    expect(md).toContain('Nombre de lignes par « Statut »');
    expect(md).toContain('| À faire | 2 |');
    // Base supprimée et bloc pas encore réglé : rien, et l'export aboutit.
    expect(md.match(/À faire/g)).toHaveLength(1);
    expect(md.match(/données de la base/g)).toHaveLength(1);
  });

  it('laisse un document sans graphique tel quel', async () => {
    const original = page([{ type: 'paragraph' }]);
    expect(await withDatabaseCharts(original)).toBe(original);
  });

  it('une panne du calcul ne bloque pas l’export', async () => {
    dashboardRun.mockRejectedValueOnce(new Error('panne'));
    const text = { type: 'paragraph', content: [{ type: 'text', text: 'Reste' }] };
    const md = docToMarkdown('R', (await withDatabaseCharts(page([chart('b'), text]))).content);
    expect(md).toContain('Reste');
    expect(md).not.toContain('Nombre de lignes');
  });

  it('l’export et l’impression d’une page l’appliquent, en disant d’où viennent les données', async () => {
    const source = { ...page([chart('b')]), title: 'Rapport' };
    const md = await (await exportPage(source, 'markdown')).data.text();
    expect(md).toContain('données de la base');
    expect(md).toContain('| À faire | 2 |');
    expect((await printableHtml(source)).html).toContain('À faire');
  });
});
