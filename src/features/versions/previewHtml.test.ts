import { describe, expect, it } from 'vitest';
import type { Page } from '@/lib/types';
import { pagePreviewHtml } from './previewHtml';

const page = (kind: Page['kind'], content: unknown) =>
  ({ id: 'p', title: 'Compte rendu', icon: null, kind, content }) as unknown as Page;

const text = (value: string) => ({ type: 'paragraph', content: [{ type: 'text', text: value }] });

describe('aperçu HTML d’une page', () => {
  const document = page('document', {
    type: 'doc',
    content: [
      { type: 'heading', attrs: { level: 1 }, content: [{ type: 'text', text: 'Décisions' }] },
      text('La maquette est validée.'),
    ],
  });

  it('garde le titre par défaut (aperçu d’une version)', async () => {
    const { html } = await pagePreviewHtml(document);
    expect(html).toContain('<h1>Compte rendu</h1>');
    expect(html).toContain('La maquette est validée.');
  });

  it('retire le titre, et lui seul, quand l’en-tête de la page le montre déjà', async () => {
    const { html } = await pagePreviewHtml(document, { title: false });
    expect(html).not.toContain('<h1>Compte rendu</h1>');
    // Le titre de niveau 1 du contenu et le texte restent.
    expect(html).toContain('Décisions');
    expect(html).toContain('La maquette est validée.');
    expect(html).toContain('<title>');
  });

  it('retire aussi le titre d’une base, et ne rend rien pour un type sans aperçu', async () => {
    const database = page('database', {
      properties: [{ id: 'title', name: 'Article', type: 'title' }],
      rows: [{ id: 'r1', cells: { title: 'Papier pointillé' } }],
      views: [{ id: 'v', name: 'Tout', type: 'table' }],
    });
    const { html } = await pagePreviewHtml(database, { title: false });
    expect(html).not.toContain('<h1>');
    expect(html).toContain('Papier pointillé');
    expect(await pagePreviewHtml(page('folder', {}))).toEqual({ html: null, total: 0 });
  });
});
