// Moteur de démonstration : le contenu d'une ligne envoyé avec sa base est vérifié comme le fait le
// cœur (`content::validate`, test `a_row_content_written_with_its_base_is_validated`).
import { describe, expect, it } from 'vitest';
import { demoBackend } from './demo';

const at = '2026-11-30T08:00:00.000Z';
const base = (rows: unknown[]) => ({
  properties: [{ id: 't', name: 'Nom', type: 'title' }],
  rows,
  views: [{ id: 'v', name: 'Tout', type: 'table' }],
  activeViewId: 'v',
});
const row = (id: string, extra: Record<string, unknown> = {}) => ({
  id,
  cells: { t: id },
  createdAt: at,
  updatedAt: at,
  ...extra,
});
const doc = (text: string) => ({
  type: 'doc',
  content: [{ type: 'paragraph', content: [{ type: 'text', text }] }],
});

describe('contenu d’une ligne écrit avec sa base', () => {
  it('un document passe, un autre contenu est refusé sans rien écrire', async () => {
    const { id } = await demoBackend.createPage(
      { kind: 'database', parentId: null, title: 'Base', icon: null },
      null,
    );
    await demoBackend.updatePage(id, { content: base([row('r1', { content: doc('Gardé') })]) });
    for (const bad of ['texte', {}, { type: 'paragraph' }, { type: 'doc', content: 'x' }]) {
      await expect(
        demoBackend.updatePage(id, {
          content: base([row('r1'), row('r2', { content: bad })]),
        }),
      ).rejects.toMatchObject({
        code: 'invalidContent',
        detail: expect.stringMatching(/^ligne « r2 » : /),
      });
    }
    // Rien d'écrit : la ligne ajoutée n'est pas là, le contenu gardé l'est.
    const rows = ((await demoBackend.getPage(id)).content as { rows: { id: string }[] }).rows;
    expect(rows.map((r) => r.id)).toEqual(['r1']);
    expect(await demoBackend.getRowContent(id, 'r1')).toEqual(doc('Gardé'));
    // Effacé (`null`) ou document : accepté.
    await demoBackend.updatePage(id, {
      content: base([row('r1', { content: null }), row('r2', { content: doc('Copié') })]),
    });
    expect(await demoBackend.getRowContent(id, 'r1')).toBeNull();
    expect(await demoBackend.getRowContent(id, 'r2')).toEqual(doc('Copié'));
  });
});
