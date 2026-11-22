import { unzipSync } from 'fflate';
import type { Content, TDocumentDefinitions } from 'pdfmake/interfaces';
import { describe, expect, it } from 'vitest';
import { docToDocx, docxBlob } from './docx';
import { docToHtml } from './html';
import { docToMarkdown } from './markdown';
import { docToPdfBlob, docToPdfDefinition, notesHeight } from './pdf';
import { docBlocks, footnotesOf } from './prosemirror';

/** Notes de bas de page (L1.1) dans tous les exports. */

const note = (...content: unknown[]) => ({ type: 'footnote', attrs: { content } });
const text = (value: string, marks?: unknown[]) => ({ type: 'text', text: value, marks });

const DOC = {
  type: 'doc',
  content: [
    {
      type: 'paragraph',
      content: [text('Premier appel'), note(text('Source '), text('A', [{ type: 'bold' }]))],
    },
    {
      type: 'bulletList',
      content: [
        {
          type: 'listItem',
          content: [
            {
              type: 'paragraph',
              content: [
                text('Dans une liste'),
                note(
                  text('Voir '),
                  text('exemple', [{ type: 'link', attrs: { href: 'https://exemple.org' } }]),
                ),
              ],
            },
          ],
        },
      ],
    },
    { type: 'paragraph', content: [text('Vide'), note()] },
  ],
};

describe('notes : numérotation des exports', () => {
  it('numérote dans l’ordre du document', () => {
    const notes = footnotesOf(docBlocks(DOC));
    expect(notes.map((n) => n.n)).toEqual([1, 2, 3]);
    expect(notes[1].content.map((n) => n.text).join('')).toBe('Voir exemple');
  });

  it('sans note, les blocs sont rendus tels quels', () => {
    const plain = { type: 'doc', content: [{ type: 'paragraph', content: [text('x')] }] };
    expect(docBlocks(plain)).toEqual(plain.content);
  });
});

describe('notes : HTML et Markdown', () => {
  it('HTML : appels liés, liste en fin de document avec retours', () => {
    const html = docToHtml('Doc', DOC);
    expect(html).toContain('<sup class="fn-ref" id="fnref-1"><a href="#fn-1">1</a></sup>');
    expect(html).toContain('<li id="fn-2">Voir <a href="https://exemple.org">exemple</a>');
    expect(html).toContain('href="#fnref-3"');
    expect(html.indexOf('class="footnotes"')).toBeGreaterThan(html.indexOf('Dans une liste'));
  });

  it('Markdown : `[^n]` et définitions en fin de document', () => {
    const md = docToMarkdown('Doc', DOC);
    expect(md).toContain('Premier appel[^1]');
    expect(md).toContain('- Dans une liste[^2]');
    expect(md).toContain('[^1]: Source **A**');
    expect(md).toContain('[^2]: Voir [exemple](https://exemple.org)');
    expect(md.trimEnd().endsWith('[^3]:')).toBe(true);
  });
});

describe('notes : Word', () => {
  it('vraies notes de bas de page de Word', async () => {
    const blob = await docxBlob(docToDocx('Doc', DOC));
    const files = unzipSync(new Uint8Array(await blob.arrayBuffer()));
    const body = new TextDecoder().decode(files['word/document.xml']);
    const notes = new TextDecoder().decode(files['word/footnotes.xml']);
    expect(body.match(/<w:footnoteReference w:id="\d"/g)).toHaveLength(3);
    expect(notes).toContain('Source ');
    expect(notes).toContain('exemple');
  });
});

/** Notes que le pied de page du PDF montre sur chaque page (`total` pages). */
function notesByPage(definition: TDocumentDefinitions, total: number): number[][] {
  const footer = definition.footer as (current: number, total: number) => Content;
  return Array.from({ length: total }, (_, i) => {
    const out = footer(i + 1, total) as { stack?: { text?: { text: string }[] }[] };
    return (out.stack ?? [])
      .filter((item) => Array.isArray(item.text))
      .map((item) => Number(item.text![0].text.trim()));
  });
}

describe('notes : PDF en bas de page', () => {
  it(
    'chaque note en bas de la page de son appel, en plusieurs passes',
    { timeout: 30_000 },
    async () => {
      const doc = {
        type: 'doc',
        content: [
          { type: 'paragraph', content: [text('Page un'), note(text('Note de la page un'))] },
          { type: 'pageBreak' },
          { type: 'paragraph', content: [text('Page deux'), note(text('Note de la page deux'))] },
          { type: 'paragraph', content: [text('Encore'), note(text('Autre note, page deux'))] },
        ],
      };
      const passes: TDocumentDefinitions[] = [];
      const blob = await docToPdfBlob('Doc', doc, undefined, async (definition) => {
        passes.push(definition);
        const { pdfBlob } = await import('./pdf');
        return pdfBlob(definition);
      });
      expect(new TextDecoder().decode((await blob.arrayBuffer()).slice(0, 5))).toBe('%PDF-');
      expect(passes.length).toBeGreaterThanOrEqual(2);
      expect(notesByPage(passes.at(-1)!, 2)).toEqual([[1], [2, 3]]);
      // Place réservée en bas des pages pour les notes.
      const margins = passes.at(-1)!.pageMargins as number[];
      expect(margins[3]).toBeGreaterThan(57);
    },
  );

  it('trop de notes pour le bas des pages : liste en fin de document', () => {
    const long = Array.from({ length: 40 }, (_, i) =>
      note(text(`Une très longue note numéro ${i} `.repeat(12))),
    );
    const doc = { type: 'doc', content: [{ type: 'paragraph', content: [text('x'), ...long] }] };
    const reserve = notesHeight(footnotesOf(docBlocks(doc)));
    const definition = docToPdfDefinition('Doc', doc, undefined, { pages: new Map(), reserve });
    expect(JSON.stringify(definition.content)).toContain('"style":"h3"');
    expect(notesByPage(definition, 1)).toEqual([[]]);
  });
});
