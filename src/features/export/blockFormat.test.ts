import { Packer } from 'docx';
import { describe, expect, it } from 'vitest';
import { docToDocx } from './docx';
import { docToHtml } from './html';
import { docToMarkdown } from './markdown';
import { docToPdfDefinition } from './pdf';
import { blockRuns, docBlocks } from './prosemirror';

/** Format des blocs façon Craft (#317) dans les exports. */
const p = (text: string, attrs: Record<string, unknown> = {}) => ({
  type: 'paragraph',
  attrs,
  content: [{ type: 'text', text }],
});
const card = (title: string) => ({
  type: 'pageLink',
  attrs: { pageId: title, title, display: 'card', columns: 2 },
});
const DOC = {
  type: 'doc',
  content: [
    {
      type: 'heading',
      attrs: { level: 1, align: 'center' },
      content: [{ type: 'text', text: 'Plan' }],
    },
    p('Un', { decoration: 'focus' }),
    p('Deux', { decoration: 'focus', variant: 'strong' }),
    p('Trois', { decoration: 'block', indent: 2, align: 'justify' }),
    p('Note', { variant: 'caption' }),
    card('Voyage'),
    card('Maison'),
    card('Jardin'),
    { type: 'pageLink', attrs: { pageId: 'x', title: 'Lien simple' } },
  ],
};

describe('format des blocs dans les exports (#317)', () => {
  it('regroupe les voisins décorés pareil et les cartes voisines', () => {
    const runs = blockRuns(docBlocks(DOC));
    expect(runs.map((r) => r.kind)).toEqual([
      'block',
      'decoration',
      'decoration',
      'block',
      'cards',
      'block',
    ]);
    const focus = runs[1];
    expect(focus.kind === 'decoration' && focus.nodes.length).toBe(2);
    const cards = runs[4];
    expect(cards.kind === 'cards' && [cards.columns, cards.nodes.length]).toEqual([2, 3]);
  });

  it('un encadré décoré garde sa décoration une fois simplifié', () => {
    const doc = {
      type: 'doc',
      content: [
        { type: 'callout', attrs: { emoji: '💡', decoration: 'block' }, content: [p('Idée')] },
      ],
    };
    expect(docBlocks(doc)[0].attrs?.decoration).toBe('block');
  });

  it('HTML : alignement, retrait, styles, décorations et grille de cartes', () => {
    const html = docToHtml('T', DOC);
    expect(html).toContain('<h2 style="text-align:center">Plan</h2>');
    expect(html.match(/<div class="deco-focus">/g)).toHaveLength(1);
    expect(html).toContain('<p class="strong">Deux</p>');
    expect(html).toContain('style="text-align:justify;margin-left:3em"');
    expect(html).toContain('<p class="caption">Note</p>');
    expect(html).toContain('grid-template-columns:repeat(2,1fr)');
    expect(html.match(/class="page-card"/g)).toHaveLength(3);
  });

  it('Markdown : la carte reste un lien en gras', () => {
    const md = docToMarkdown('T', DOC);
    expect(md).toContain('**📄 Voyage**');
    expect(md).toContain('**📄 Lien simple**');
  });

  it('PDF et Word se construisent', async () => {
    const pdf = JSON.stringify(docToPdfDefinition('T', DOC).content);
    expect(pdf).toContain('"alignment":"center"');
    expect(pdf).toContain('"alignment":"justify"');
    const blob = await Packer.toBlob(docToDocx('T', DOC));
    expect(blob.size).toBeGreaterThan(0);
  });
});
