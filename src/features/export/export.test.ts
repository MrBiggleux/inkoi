import { strFromU8, unzipSync } from 'fflate';
import { Editor, type JSONContent } from '@tiptap/core';
import { describe, expect, it } from 'vitest';
import { documentExtensions } from '@/features/editor/extensions';
import { formatValue } from '@/lib/formula';
import { CSV_BOM, csvField, tableToCsv } from './csv';
import { docToDocx, docxBlob } from './docx';
import { exportFilename, pageHeading, slugify } from './filename';
import { escapeHtml } from './escape';
import { docToHtml, inlineToHtml, pageToHtml, tableToHtml } from './html';
import { exportFormatsFor, exportPage, FORMAT_LABELS } from './index';
import { docToMarkdown, escapeMarkdown, inlineToMarkdown, tableToMarkdown } from './markdown';
import { docToPdfDefinition } from './pdf';
import { textColor, type PMMark } from './prosemirror';
import { notebookToSvg } from './svg';
import { databaseTable, spreadsheetTable } from './table';
import {
  makePage,
  SAMPLE_DATABASE,
  SAMPLE_DOC,
  SAMPLE_NOTEBOOK,
  SAMPLE_SHEET,
} from './test-fixtures';
import { PRINT_INK } from '@/features/theme/contentColors';

async function blobText(blob: Blob): Promise<string> {
  return new TextDecoder().decode(await blob.arrayBuffer());
}

describe('exportFormatsFor', () => {
  it('propose les formats adaptés à chaque type de page', () => {
    expect(exportFormatsFor('document')).toEqual(['pdf', 'docx', 'markdown', 'html']);
    expect(exportFormatsFor('notebook')).toEqual(['pdf', 'svg']);
    expect(exportFormatsFor('database')).toEqual(['pdf', 'docx', 'markdown', 'html', 'csv']);
    expect(exportFormatsFor('spreadsheet')).toEqual([
      'xlsx',
      'pdf',
      'docx',
      'markdown',
      'html',
      'csv',
    ]);
    expect(exportFormatsFor('folder')).toEqual([]);
  });

  it('libellés et extensions', () => {
    expect(FORMAT_LABELS.docx.label).toBe('Word (.docx)');
    expect(FORMAT_LABELS.markdown.extension).toBe('md');
    expect(FORMAT_LABELS.svg.mime).toBe('image/svg+xml');
  });
});

describe('noms de fichiers', () => {
  it('retire les accents et la ponctuation', () => {
    expect(slugify("Réunion d'équipe : été 2026 !")).toBe('reunion-d-equipe-ete-2026');
    expect(slugify('Cœur & âme')).toBe('coeur-ame');
    expect(exportFilename('Mes notes', 'pdf')).toBe('mes-notes.pdf');
  });

  it('utilise « sans-titre » par défaut', () => {
    expect(slugify('   ')).toBe('sans-titre');
    expect(slugify('📝')).toBe('sans-titre');
  });

  it("titre affiché avec l'icône", () => {
    expect(pageHeading({ title: 'Plan', icon: '🚀' })).toBe('🚀 Plan');
    expect(pageHeading({ title: '', icon: null })).toBe('Sans titre');
  });
});

describe('Markdown', () => {
  const md = docToMarkdown('📝 Réunion', SAMPLE_DOC);

  it("titre H1 puis titres décalés d'un niveau", () => {
    expect(md.startsWith('# 📝 Réunion\n')).toBe(true);
    expect(md).toContain('\n## Ordre du jour\n');
    expect(md).toContain('\n### Listes\n');
    expect(md).toContain('\n#### Divers\n');
  });

  it('marques et liens', () => {
    expect(md).toContain(
      'Texte **gras**, *italique*, ~~barré~~, <u>souligné</u>, m<sup>2</sup>, H<sub>2</sub>O, ==surligné==, `code` et un [lien](https://notylus.app).',
    );
  });

  it('saut de ligne et échappement', () => {
    expect(md).toContain('Ligne 1\\\nLigne 2 avec \\<balise\\> & "guillemets"');
    expect(escapeMarkdown('a*b_c[d]')).toBe('a\\*b\\_c\\[d\\]');
  });

  it('listes imbriquées, numérotées et tâches', () => {
    expect(md).toContain('- Premier point\n- Deuxième point\n  - Sous-point');
    expect(md).toContain('3. Trois\n4. Quatre\n   1. Imbriqué');
    expect(md).toContain('- [x] Préparer les slides\n- [ ] Envoyer le compte rendu');
  });

  it('citation, code, séparateur, calcul et nœud inconnu', () => {
    expect(md).toContain('> Une citation inspirante.');
    expect(md).toContain('```ts\nconst total = prix * 2;\nconsole.log("ok");\n```');
    expect(md).toContain('\n---\n');
    expect(md).toContain('`2 + 3 * 4 = 14`');
    expect(md).toContain("Contenu d'un nœud inconnu");
  });

  it('clôture de code plus longue que le contenu', () => {
    const doc = {
      type: 'doc',
      content: [{ type: 'codeBlock', content: [{ type: 'text', text: '```\nx\n```' }] }],
    };
    expect(docToMarkdown('T', doc)).toContain('````\n```\nx\n```\n````');
  });

  it('titre et légende d’un bloc de code (#291)', () => {
    const doc = {
      type: 'doc',
      content: [
        {
          type: 'codeBlock',
          attrs: { language: 'ts', title: 'main.ts', caption: 'Point d’entrée' },
          content: [{ type: 'text', text: 'start();' }],
        },
      ],
    };
    expect(docToMarkdown('T', doc)).toContain(
      '**main.ts**\n\n```ts\nstart();\n```\n\n*Point d’entrée*',
    );
    const html = docToHtml('T', doc);
    expect(html).toContain('<div class="code-title">main.ts</div>');
    expect(html).toContain('<figcaption>Point d’entrée</figcaption>');
  });

  it('échéance d’une tâche, dans chaque format (#729)', async () => {
    const task = (due: string | null, time: string | null) => ({
      type: 'taskItem',
      attrs: { checked: false, due, time, reminder: '15', priority: 'high', flagged: true },
      content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Appeler' }] }],
    });
    const doc = {
      type: 'doc',
      content: [{ type: 'taskList', content: [task('2026-03-12', '09:30'), task(null, null)] }],
    };
    const written = 'Appeler (jeudi 12 mars 2026 à 09:30)';
    expect(docToMarkdown('T', doc)).toContain(`- [ ] ${written}\n- [ ] Appeler\n`);
    const word = unzipSync(
      new Uint8Array(await (await docxBlob(docToDocx('T', doc))).arrayBuffer()),
    );
    const texts = {
      html: docToHtml('T', doc).replace(/<style[^]*?<\/style>|<[^>]*>/g, ''),
      pdf: JSON.stringify(docToPdfDefinition('T', doc).content).replace(/"\},\{"text":"/g, ''),
      word: strFromU8(word['word/document.xml']).replace(/<[^>]*>/g, ''),
    };
    for (const [format, text] of Object.entries(texts)) {
      expect(text, format).toContain(written);
      // Une seule échéance, et rien du rappel, de la priorité ni de l'indicateur.
      expect(text.match(/\(/g), format).toHaveLength(1);
    }
  });

  it('échéance d’une tâche dans une cellule de tableau (#729)', () => {
    const cell = (...content: unknown[]) => ({ type: 'tableCell', content });
    const text = (value: string) => ({
      type: 'paragraph',
      content: [{ type: 'text', text: value }],
    });
    const task = (value: string, due: string | null, ...inner: unknown[]) => ({
      type: 'taskList',
      content: [{ type: 'taskItem', attrs: { due }, content: [text(value), ...inner] }],
    });
    const doc = {
      type: 'doc',
      content: [
        {
          type: 'table',
          content: [
            {
              type: 'tableRow',
              content: [
                cell(task('Appeler', '2026-03-12', task('Noter', '2026-03-13'))),
                cell(task('Sans date', null)),
              ],
            },
          ],
        },
      ],
    };
    const written = ['Appeler (jeudi 12 mars 2026)', 'Noter (vendredi 13 mars 2026)'];
    for (const out of [docToMarkdown('T', doc), docToHtml('T', doc)])
      for (const line of written) expect(out).toContain(line);
    // Sans échéance, rien ne s'ajoute : la cellule s'arrête à son texte.
    expect(docToMarkdown('T', doc)).toContain('| Sans date |');
    expect(docToHtml('T', doc)).toContain('Sans date</td>');
  });

  it('encart de fichiers : titre puis liste des fichiers (#295)', () => {
    const doc = {
      type: 'doc',
      content: [
        {
          type: 'fileBox',
          attrs: { title: 'Contrats' },
          content: [
            { type: 'attachment', attrs: { id: 'a', name: 'bail.pdf', size: 0 } },
            { type: 'attachment', attrs: { id: 'b', name: 'assurance.pdf', size: 0 } },
          ],
        },
        { type: 'fileBox', attrs: { title: null } },
      ],
    };
    const md = docToMarkdown('T', doc);
    expect(md).toContain('**Contrats**\n\n📎 bail.pdf\n\n📎 assurance.pdf');
    expect(docToHtml('T', doc)).toContain('<strong>Contrats</strong>');
  });

  it('protège les débuts de ligne ambigus', () => {
    const doc = {
      type: 'doc',
      content: [{ type: 'paragraph', content: [{ type: 'text', text: '# pas un titre' }] }],
    };
    expect(docToMarkdown('T', doc)).toContain('\\# pas un titre');
  });

  it('document vide', () => {
    expect(docToMarkdown('Vide', null)).toBe('# Vide\n');
  });

  it('tableau GFM avec échappement des barres verticales', () => {
    const out = tableToMarkdown({
      headers: ['A', 'B'],
      rows: [
        ['x|y', '1'],
        ['multi\nligne', '2'],
      ],
    });
    expect(out).toBe('| A | B |\n| --- | --- |\n| x\\|y | 1 |\n| multi<br>ligne | 2 |');
  });
});

describe('HTML', () => {
  const html = docToHtml('📝 Réunion <test>', SAMPLE_DOC);

  it('document autonome avec titre', () => {
    expect(html.startsWith('<!DOCTYPE html>')).toBe(true);
    expect(html).toContain('<html lang="fr">');
    expect(html).toContain('<title>📝 Réunion &lt;test&gt;</title>');
    expect(html).toContain('<h1>📝 Réunion &lt;test&gt;</h1>');
    expect(html).toContain('@page { size: A4; margin: 18mm; }');
  });

  it('échappe le contenu', () => {
    expect(html).toContain('Ligne 1<br>Ligne 2 avec &lt;balise&gt; &amp; &quot;guillemets&quot;');
    expect(escapeHtml('<a href="x">&</a>')).toBe('&lt;a href=&quot;x&quot;&gt;&amp;&lt;/a&gt;');
  });

  it('rend les blocs', () => {
    expect(html).toContain('<h2>Ordre du jour</h2>');
    expect(html).toContain('<a href="https://notylus.app">lien</a>');
    expect(html).toContain('<mark>surligné</mark>');
    expect(html).toContain('m<sup>2</sup>, H<sub>2</sub>O');
    expect(html).toContain('<ol start="3"><li>Trois</li>');
    expect(html).toContain('☑');
    expect(html).toContain('☐');
    expect(html).toContain('<pre><code class="language-ts" data-language="ts">');
    expect(html).toContain('<code>2 + 3 * 4</code> = <strong>14</strong>');
    expect(html).toContain('<blockquote><p>Une citation inspirante.</p></blockquote>');
  });

  it('neutralise les liens javascript:', () => {
    const doc = {
      type: 'doc',
      content: [
        {
          type: 'paragraph',
          content: [
            {
              type: 'text',
              text: 'x',
              marks: [{ type: 'link', attrs: { href: 'javascript:alert(1)' } }],
            },
          ],
        },
      ],
    };
    expect(docToHtml('T', doc)).not.toContain('javascript:');
  });

  it('tableau avec en-tête', () => {
    const out = tableToHtml({ headers: ['Nom'], rows: [['<b>']], bold: [[true]] });
    expect(out).toContain('<thead><tr><th>Nom</th></tr></thead>');
    expect(out).toContain('<td><strong>&lt;b&gt;</strong></td>');
  });

  it('carnet : SVG pleine page', () => {
    const out = pageToHtml(makePage('notebook', SAMPLE_NOTEBOOK));
    expect(out).toContain('<svg');
    expect(out).toContain('@page { size: A4; margin: 0; }');
  });

  it('carnet de plusieurs pages : une feuille par page', () => {
    const out = pageToHtml(
      makePage('notebook', {
        pages: [
          { id: 'a', strokes: [] },
          { id: 'b', strokes: [] },
        ],
      }),
    );
    expect(out.match(/<svg\b/g)).toHaveLength(2);
    expect(out).toContain('break-after: page');
  });
});

describe('CSV', () => {
  it('guillemets RFC 4180', () => {
    expect(csvField('simple')).toBe('simple');
    expect(csvField('a;b')).toBe('"a;b"');
    expect(csvField('dit "bonjour"')).toBe('"dit ""bonjour"""');
    expect(csvField('deux\nlignes')).toBe('"deux\nlignes"');
  });

  it('BOM UTF-8, séparateur « ; » et CRLF', () => {
    const csv = tableToCsv({ headers: ['Nom', 'Note'], rows: [['Élise', '12,5']] });
    expect(csv.startsWith(CSV_BOM)).toBe(true);
    expect(csv).toBe(`${CSV_BOM}Nom;Note\r\nÉlise;12,5\r\n`);
  });
});

describe('tableaux', () => {
  it('base de données : propriétés visibles et valeurs formatées', () => {
    const table = databaseTable(SAMPLE_DATABASE);
    expect(table.headers).toEqual([
      'Nom',
      'Statut',
      'Étiquettes',
      'Échéance',
      'Validé',
      'Prix',
      'Quantité',
      'Total',
    ]);
    const [first, second] = table.rows;
    expect(first[0]).toBe('Devis; client');
    expect(first[1]).toBe('Terminé');
    expect(first[2]).toBe('Urgent, Client');
    expect(first[3]).toMatch(/21 oct\.? 2026/);
    expect(first[4]).toBe('✓');
    expect(first[7]).toBe('36');
    expect(second[2]).toBe('');
    expect(second[4]).toBe('');
    expect(second[7]).toBe('10');
    expect(table.align?.[0][7]).toBe('right');
  });

  it('base de données → CSV', () => {
    const csv = tableToCsv(databaseTable(SAMPLE_DATABASE));
    expect(csv.split('\r\n')[1].startsWith('"Devis; client";Terminé;Urgent, Client;')).toBe(true);
  });

  it('tableur : formules calculées et plage utilisée', () => {
    const table = spreadsheetTable(SAMPLE_SHEET);
    expect(table.headers).toEqual(['Article', 'Prix', 'Qté', 'Total']);
    expect(table.rows).toEqual([
      ['Stylo', '2', '10', '20'],
      ['Cahier', '4', '3', '12'],
      ['Total', '', '', '32'],
    ]);
    expect(table.bold?.[2]).toEqual([true, false, false, true]);
    expect(table.align?.[0][3]).toBe('right');
  });

  it('tableur : lignes et colonnes vides finales retirées, plage depuis A1', () => {
    const table = spreadsheetTable({
      cells: { B3: { v: 'x' }, A1: { v: '' } },
      rows: 50,
      cols: 12,
      charts: [],
    });
    expect(table.headers).toEqual(['', '']);
    expect(table.rows).toEqual([
      ['', ''],
      ['', 'x'],
    ]);
  });

  it('tableur : erreurs et formats', () => {
    const table = spreadsheetTable({
      cells: { A1: { v: 'Val' }, A2: { v: '=1/0' }, A3: { v: '0,5', format: 'percent' } },
      rows: 10,
      cols: 5,
      charts: [],
    });
    expect(table.rows[0][0]).toBe('#DIV/0!');
    expect(table.rows[1][0]).toBe(formatValue(0.5, 'percent'));
  });

  it('tableur vide', () => {
    expect(spreadsheetTable(null)).toEqual({ headers: [], rows: [], bold: [], align: [] });
  });
});

describe('SVG du carnet', () => {
  it('papier + tracés, surligneur translucide', () => {
    const svg = notebookToSvg('Croquis & idées', SAMPLE_NOTEBOOK);
    expect(svg).toContain('viewBox="0 0 1000 1414"');
    expect(svg).toContain('<title>Croquis &amp; idées</title>');
    expect(svg).toContain('fill="#1d3b8f"');
    expect(svg).toContain('fill="#ffd400" fill-opacity="0.35"');
    expect(svg.match(/<svg\b/g)).toHaveLength(1);
  });

  it('plusieurs pages (#2) : l’une sous l’autre, chacune avec son papier', () => {
    const svg = notebookToSvg('Carnet', {
      paper: 'blank',
      pages: [
        { id: 'a', strokes: [] },
        { id: 'b', paper: 'grid', strokes: [] },
      ],
    });
    expect(svg).toContain('viewBox="0 0 1000 2868"');
    expect(svg).toContain('translate(0 1454)');
    expect(svg.match(/<g class="paper">/g)).toHaveLength(2);
  });

  it('images et zones de texte (#107) : sous l’encre, texte en lignes', () => {
    const content = {
      paper: 'blank',
      font: 'kalam',
      pages: [
        {
          id: 'a',
          strokes: [],
          images: [{ id: 'i', ref: 'photo', x: 500, y: 300, width: 400, ratio: 0.5, rotate: 90 }],
          texts: [
            {
              id: 't',
              text: 'Bonjour <monde>\nsuite',
              x: 100,
              y: 100,
              width: 600,
              size: 30,
              color: '#b3402f',
            },
          ],
        },
      ],
    };
    const svg = notebookToSvg(
      'Carnet',
      content,
      new Map([['photo', 'data:image/png;base64,AAAA']]),
    );
    expect(svg).toContain('href="data:image/png;base64,AAAA"');
    expect(svg).toContain('x="300" y="200" width="400" height="200"');
    expect(svg).toContain('rotate(90 500 300)');
    expect(svg).toContain('font-family="Kalam');
    expect(svg).toContain('fill="#b3402f"');
    expect(svg).toContain('>Bonjour &lt;monde&gt;</tspan><tspan x="100" y="167.5">suite</tspan>');
    // Ordre : papier, objets, encre.
    expect(svg.indexOf('class="objects"')).toBeLessThan(svg.indexOf('class="ink"'));
    // Sans données, l'image est omise ; le texte reste.
    const bare = notebookToSvg('Carnet', content);
    expect(bare).not.toContain('<image');
    expect(bare).toContain('<text');
  });
});

describe('exportPage', () => {
  it("Markdown d'un document", async () => {
    const result = await exportPage(makePage('document', SAMPLE_DOC), 'markdown');
    expect(result.filename).toBe('reunion-d-equipe.md');
    expect(result.mime).toBe(FORMAT_LABELS.markdown.mime);
    expect(await blobText(result.data)).toContain("# 📝 Réunion d'équipe");
  });

  it("CSV d'un tableur", async () => {
    const result = await exportPage(makePage('spreadsheet', SAMPLE_SHEET, 'Budget'), 'csv');
    expect(result.filename).toBe('budget.csv');
    expect(await blobText(result.data)).toContain('Stylo;2;10;20');
  });

  it('refuse un format incompatible', async () => {
    await expect(exportPage(makePage('notebook', SAMPLE_NOTEBOOK), 'csv')).rejects.toThrow(
      /indisponible/,
    );
    await expect(exportPage(makePage('folder', null), 'pdf')).rejects.toThrow();
  });

  it("DOCX d'un document et d'une base", async () => {
    for (const page of [makePage('document', SAMPLE_DOC), makePage('database', SAMPLE_DATABASE)]) {
      const result = await exportPage(page, 'docx');
      expect(result.mime).toBe(FORMAT_LABELS.docx.mime);
      expect(result.filename.endsWith('.docx')).toBe(true);
      const bytes = new Uint8Array(await result.data.arrayBuffer());
      expect(bytes.length).toBeGreaterThan(1000);
      expect(String.fromCharCode(bytes[0], bytes[1])).toBe('PK');
    }
  });

  it('DOCX : exposant et indice en vraies positions de Word (w:vertAlign)', async () => {
    const result = await exportPage(makePage('document', SAMPLE_DOC), 'docx');
    const files = unzipSync(new Uint8Array(await result.data.arrayBuffer()));
    const xml = strFromU8(files['word/document.xml']);
    expect(xml).toContain('<w:vertAlign w:val="superscript"/>');
    expect(xml).toContain('<w:vertAlign w:val="subscript"/>');
  });
});

describe('aperçus de liens', () => {
  const doc = (attrs: Record<string, unknown>) => ({
    type: 'doc',
    content: [{ type: 'linkPreview', attrs }],
  });
  const preview = {
    url: 'https://www.exemple.fr/article',
    title: 'Un <titre> & plus',
    description: "Résumé de l'article",
    siteName: 'Le Journal',
  };

  it("s'exporte en Markdown sous forme de citation liée", () => {
    const md = docToMarkdown('Notes', doc(preview));
    expect(md).toContain('> [**Un \\<titre\\> & plus**](https://www.exemple.fr/article)');
    expect(md).toContain("> Résumé de l'article");
  });

  it("s'exporte en HTML, échappé, avec le site", () => {
    const html = docToHtml('Notes', doc(preview));
    expect(html).toContain('class="link-preview layout-small"');
    expect(html).toContain('href="https://www.exemple.fr/article"');
    expect(html).toContain('Un &lt;titre&gt; &amp; plus');
    expect(html).toContain('Le Journal');
  });

  it("utilise l'adresse et le domaine sans métadonnées, et neutralise les liens dangereux", () => {
    expect(docToHtml('Notes', doc({ url: 'https://www.site.fr/x' }))).toContain('>site.fr<');
    expect(docToHtml('Notes', doc({ url: 'javascript:alert(1)', title: 'piège' }))).not.toContain(
      'javascript:',
    );
    expect(docToMarkdown('Notes', doc({ url: '' }))).not.toContain('>');
  });
});

describe('couleurs du texte', () => {
  const doc = {
    type: 'doc',
    content: [
      {
        type: 'paragraph',
        content: [
          {
            type: 'text',
            text: 'rouge',
            marks: [{ type: 'textStyle', attrs: { color: '#E5534B' } }],
          },
          { type: 'text', text: ' et ' },
          {
            type: 'text',
            text: 'surligné',
            marks: [{ type: 'highlight', attrs: { color: 'rgba(59, 130, 246, 0.28)' } }],
          },
          {
            type: 'text',
            text: ' piège',
            marks: [{ type: 'textStyle', attrs: { color: 'red;background:url(x)' } }],
          },
        ],
      },
    ],
  };

  it('HTML : couleurs normalisées, valeurs douteuses ignorées', () => {
    const html = docToHtml('Notes', doc);
    expect(html).toContain('<span style="color: #e5534b">rouge</span>');
    expect(html).toContain(
      '<mark style="background-color: rgba(59, 130, 246, 0.28)">surligné</mark>',
    );
    expect(html).not.toContain('url(x)');
  });

  it('Markdown : un texte en couleur ou en dégradé revient avec toutes ses marques', () => {
    const e = new Editor({ extensions: documentExtensions('page') });
    const text = (value: string, ...marks: PMMark[]) => ({ type: 'text', text: value, marks });
    const gradient = { type: 'textStyle', attrs: { color: '#df4f12', gradient: 'sunset' } };
    const red = { type: 'textStyle', attrs: { color: '#e5534b', gradient: null } };
    const tint = {
      type: 'highlight',
      attrs: { color: 'rgba(232, 51, 142, 0.28)', gradient: 'candy' },
    };
    const link = { type: 'link', attrs: { href: 'https://exemple.org' } };
    const nodes = [
      text('gras', gradient, { type: 'bold' }),
      // Les espaces de bord restent hors des balises : sans couleur au retour.
      text('et', red),
      text('a*b_c <d> & `e` [f] | 1 = 2', red, { type: 'italic' }, { type: 'underline' }),
      text('surligné', tint),
      text('barré', tint, gradient, { type: 'strike' }, { type: 'superscript' }),
      text('lien', link, gradient, { type: 'bold' }),
    ];
    const content: JSONContent = { type: 'doc', content: [{ type: 'paragraph', content: nodes }] };
    e.commands.setContent(content);
    const before = e.getJSON().content?.[0].content;
    const markdown = inlineToMarkdown(before as Parameters<typeof inlineToMarkdown>[0]);
    e.commands.setContent(markdown, { contentType: 'markdown' });
    expect(e.getJSON().content?.[0].content, markdown).toEqual(before);
    // Sans couleur enregistrée : le dégradé suffit.
    const alone = { type: 'textStyle', attrs: { gradient: 'sunset' } };
    expect(inlineToMarkdown([text('a', alone)])).toBe(
      '<span data-gradient="sunset" style="color: #df4f12">a</span>',
    );
    e.destroy();
  });

  it('dégradés : gardés en HTML, relisibles en Markdown, unis en PDF et Word', () => {
    const node = (gradient: string) => ({
      type: 'text',
      text: 'cap 🌅',
      marks: [{ type: 'textStyle', attrs: { color: '#df4f12', gradient } }],
    });
    const html = inlineToHtml([node('45 #0055ff #ff00aa')]);
    expect(html).toContain('background-image: linear-gradient(45deg, #0055ff, #ff00aa)');
    expect(html).toContain('color: #df4f12');
    expect(html).toContain('<span style="-webkit-text-fill-color: initial">🌅</span>');
    expect(inlineToHtml([node('x; background: url(y)')])).toBe(
      '<span style="color: #df4f12">cap 🌅</span>',
    );
    expect(inlineToMarkdown([node('sunset')])).toBe(
      '<span data-gradient="sunset" style="color: #df4f12">cap 🌅</span>',
    );
    expect(textColor(node('sunset'))).toBe('#df4f12');
    const tint = {
      type: 'highlight',
      attrs: { color: 'rgba(0, 85, 255, 0.28)', gradient: 'candy' },
    };
    expect(inlineToHtml([{ type: 'text', text: 'a', marks: [tint] }])).toContain(
      '<mark style="background: linear-gradient(90deg, rgba(',
    );
  });

  it('Markdown : couleur en HTML en ligne, surlignage en ==', () => {
    const md = docToMarkdown('Notes', doc);
    expect(md).toContain('<span style="color: #e5534b">rouge</span>');
    expect(md).toContain('==surligné==');
  });
});

describe('tickets Jira', () => {
  const issue = {
    key: 'PAY-42',
    summary: 'Bouton « Payer » inactif',
    url: 'https://acme.atlassian.net/browse/PAY-42',
    siteName: 'Acme',
    status: { name: 'En cours', category: 'indeterminate' },
    issueType: { name: 'Bug' },
    assignee: { name: 'Camille Martin' },
    priority: { name: 'Haute' },
  };
  const doc = (attrs: Record<string, unknown>) => ({
    type: 'doc',
    content: [{ type: 'jiraIssue', attrs }],
  });

  it('Markdown : clé, titre lié et détails', () => {
    const md = docToMarkdown('Notes', doc({ reference: 'PAY-42', issue }));
    expect(md).toContain(
      '[**PAY-42 — Bouton « Payer » inactif**](https://acme.atlassian.net/browse/PAY-42)',
    );
    expect(md).toContain('En cours · Bug · assigné à Camille Martin · priorité haute');
  });

  it("HTML : carte avec le site, et référence seule si le ticket n'a jamais été chargé", () => {
    expect(docToHtml('Notes', doc({ reference: 'PAY-42', issue }))).toContain('Jira · Acme');
    expect(docToHtml('Notes', doc({ reference: 'PAY-7', issue: null }))).toContain('PAY-7');
  });
});

describe('issues GitHub', () => {
  const issue = {
    title: 'Export PDF trop lent',
    url: 'https://github.com/acme/api/issues/42',
    state: 'closed',
    stateReason: 'not-planned',
    labels: [{ name: 'bug', color: 'd73a4a', description: null }],
    assignees: [{ login: 'zoe', avatarUrl: '' }],
  };
  const doc = (attrs: Record<string, unknown>) => ({
    type: 'doc',
    content: [{ type: 'githubIssue', attrs }],
  });

  it('Markdown : référence et titre liés, état, étiquettes et personnes', () => {
    const md = docToMarkdown('Notes', doc({ reference: 'acme/api#42', issue }));
    expect(md).toContain(
      '[**acme/api#42 — Export PDF trop lent**](https://github.com/acme/api/issues/42)',
    );
    expect(md).toContain('Non prévue · bug · @zoe');
  });

  it("HTML : carte GitHub, et référence seule si l'issue n'a jamais été chargée", () => {
    expect(docToHtml('Notes', doc({ reference: 'acme/api#42', issue }))).toContain('GitHub');
    expect(docToHtml('Notes', doc({ reference: 'acme/api#7', issue: null }))).toContain(
      'acme/api#7',
    );
  });
});

describe('listes et tableaux Jira', () => {
  const issue = (key: string, summary: string) => ({
    key,
    summary,
    url: `https://acme.atlassian.net/browse/${key}`,
    status: { name: 'En cours' },
    assignee: { name: 'Camille Martin' },
    priority: { name: 'Haute' },
    dueDate: '2026-11-03',
  });

  it("une liste devient son titre suivi d'un tableau des tickets", () => {
    const md = docToMarkdown('Notes', {
      type: 'doc',
      content: [
        {
          type: 'jiraList',
          attrs: {
            source: { kind: 'filter', filterId: '10', name: 'Bugs ouverts' },
            result: { issues: [issue('PAY-1', 'Payer'), issue('PAY-2', 'Rembourser')] },
          },
        },
      ],
    });
    expect(md).toContain('**Bugs ouverts**');
    expect(md).toContain('| PAY-2 | Rembourser | En cours | Camille Martin | Haute | 2026-11-03 |');
  });

  it('un tableau garde la colonne de chaque ticket', () => {
    const html = docToHtml('Notes', {
      type: 'doc',
      content: [
        {
          type: 'jiraBoard',
          attrs: {
            boardName: 'Équipe',
            result: {
              board: {
                name: 'Équipe Paiement',
                columns: [{ name: 'À faire', issues: [issue('PAY-3', 'Reçu')] }],
              },
            },
          },
        },
      ],
    });
    expect(html).toContain('Équipe Paiement');
    expect(html).toContain('<td>À faire</td>');
  });
});

describe('blocs de mise en page', () => {
  const p = (text: string) => ({ type: 'paragraph', content: [{ type: 'text', text }] });
  const doc = {
    type: 'doc',
    content: [
      {
        type: 'callout',
        attrs: { emoji: '⚠️', color: 'yellow' },
        content: [p('Sauvegardez avant la mise à jour.')],
      },
      {
        type: 'details',
        attrs: { heading: 2, open: true },
        content: [
          { type: 'detailsSummary', content: [{ type: 'text', text: 'Détails techniques' }] },
          { type: 'detailsContent', content: [p('Contenu replié')] },
        ],
      },
      {
        type: 'columns',
        attrs: { widths: [0.6, 0.4] },
        content: [
          { type: 'column', content: [p('Colonne gauche')] },
          { type: 'column', content: [p('Colonne droite')] },
        ],
      },
      {
        type: 'table',
        content: [
          {
            type: 'tableRow',
            content: [
              { type: 'tableHeader', content: [p('Ville')] },
              { type: 'tableHeader', content: [p('Jours')] },
            ],
          },
          {
            type: 'tableRow',
            content: [
              { type: 'tableCell', content: [p('Lisbonne')] },
              { type: 'tableCell', content: [p('4')] },
            ],
          },
        ],
      },
      {
        type: 'paragraph',
        content: [
          { type: 'text', text: 'Voir ' },
          { type: 'pageMention', attrs: { pageId: 'x', title: 'Budget' } },
        ],
      },
      { type: 'pageLink', attrs: { pageId: 'y', title: 'Itinéraire' } },
      {
        type: 'attachment',
        attrs: { id: 'a', name: 'billet.pdf', mime: 'application/pdf', size: 245760 },
      },
      {
        type: 'image',
        attrs: {
          src: 'https://exemple.fr/photo.jpg',
          alt: 'Tage',
          caption: 'Coucher de soleil',
          width: 60,
        },
      },
      { type: 'image', attrs: { src: 'javascript:alert(1)', alt: 'piège' } },
    ],
  };

  it('Markdown', () => {
    const md = docToMarkdown('Voyage', doc);
    expect(md).toContain('> ⚠️ Sauvegardez avant la mise à jour.');
    expect(md).toContain('### Détails techniques');
    expect(md).toContain('Contenu replié');
    expect(md).toContain('Colonne gauche\n\nColonne droite');
    expect(md).toContain('| Ville | Jours |');
    expect(md).toContain('| Lisbonne | 4 |');
    expect(md).toContain('Voir Budget');
    expect(md).toContain('**📄 Itinéraire**');
    expect(md).toContain('📎 billet.pdf (240 Ko)');
    expect(md).toContain('![Tage](https://exemple.fr/photo.jpg)\n*Coucher de soleil*');
  });

  it('HTML : tableau, figure, et images douteuses ignorées', () => {
    const html = docToHtml('Voyage', doc);
    expect(html).toContain('<th>Ville</th>');
    expect(html).toContain(
      '<figure style="width: 60%"><img src="https://exemple.fr/photo.jpg" alt="Tage"><figcaption>Coucher de soleil</figcaption></figure>',
    );
    expect(html).not.toContain('javascript:');
    expect(html).toContain('<h3>Détails techniques</h3>');
  });
});

describe('blocs riches (priorité 2)', () => {
  const p = (...content: object[]) => ({ type: 'paragraph', content });
  const t = (text: string) => ({ type: 'text', text });
  const doc = {
    type: 'doc',
    content: [
      { type: 'tableOfContents' },
      { type: 'heading', attrs: { level: 1 }, content: [t('Objectifs')] },
      { type: 'heading', attrs: { level: 2 }, content: [t('Planning')] },
      p(t('Énergie : '), { type: 'mathInline', attrs: { latex: 'E = mc^2' } }),
      { type: 'mathBlock', attrs: { latex: '\\frac{1}{3}' } },
      p(
        t('Point '),
        {
          type: 'dateMention',
          attrs: { id: 'd', date: '2026-10-22', time: '09:00', reminder: '0' },
        },
        t(' avec '),
        { type: 'personMention', attrs: { name: 'Marie' } },
      ),
      { type: 'mermaid', attrs: { code: 'flowchart LR\n  a --> b' } },
      { type: 'embed', attrs: { url: 'https://youtu.be/dQw4w9WgXcQ' } },
      { type: 'databaseView', attrs: { pageId: 'db' } },
      {
        type: 'diagram',
        attrs: {
          diagram: {
            schema: 1,
            mode: 'flow',
            nodes: [
              { id: 'a', shape: 'rounded', x: 0, y: 0, width: 160, height: 60, text: 'Étape' },
            ],
            edges: [],
            ink: [],
            viewport: { x: 0, y: 0, zoom: 1 },
          },
        },
      },
      {
        type: 'drawing',
        attrs: {
          height: 200,
          strokes: [
            {
              id: 's',
              tool: 'pen',
              color: 'currentColor',
              size: 6,
              points: [
                { x: 10, y: 10, p: 0.5 },
                { x: 200, y: 120, p: 0.5 },
              ],
            },
          ],
        },
      },
    ],
  };

  it('Markdown', () => {
    const md = docToMarkdown('Plan', doc);
    expect(md).toMatch(/- Objectifs\n- \u2003Planning/);
    expect(md).toContain('Énergie : $E = mc^2$');
    expect(md).toContain('$$\n\\frac{1}{3}\n$$');
    expect(md).toContain('🔔 jeudi 22 octobre 2026 à 09:00 avec @Marie');
    expect(md).toContain('```mermaid\nflowchart LR');
    expect(md).toContain(
      '▶ YouTube : [https://youtu.be/dQw4w9WgXcQ](https://youtu.be/dQw4w9WgXcQ)',
    );
    expect(md).toContain('![Dessin](data:image/svg+xml;base64,');
    // Bloc diagramme (#123) : une image SVG, ses textes accentués intacts.
    const diagram = /!\[Diagramme\]\(data:image\/svg\+xml;base64,([^)]+)\)/.exec(md);
    expect(diagram).not.toBeNull();
    const svg = new TextDecoder().decode(
      Uint8Array.from(atob(diagram![1]), (c) => c.charCodeAt(0)),
    );
    expect(svg).toContain('Étape');
  });

  it('HTML : équations en MathML, dessin en SVG', () => {
    const html = docToHtml('Plan', doc);
    expect(html).toContain('<math');
    expect(html).toContain('class="math"');
    expect(html).toContain('src="data:image/svg+xml;base64,');
    expect(atob(html.match(/data:image\/svg\+xml;base64,([^"]+)/)![1])).toContain(
      `fill="${PRINT_INK}"`,
    );
  });

  it('Word et PDF', async () => {
    const page = makePage('document', doc, 'Plan');
    expect((await exportPage(page, 'docx')).data.size).toBeGreaterThan(1000);
    expect((await exportPage(page, 'pdf')).data.size).toBeGreaterThan(1000);
  }, 30_000);
});

describe('pages Confluence', () => {
  const page = (id: string, title: string) => ({
    id,
    title,
    url: `https://acme.atlassian.net/wiki/spaces/DOC/pages/${id}`,
    siteName: 'Acme',
    space: { key: 'DOC', name: 'Documentation' },
    author: 'Léa Dubois',
    modified: '2026-10-28T16:30:00.000Z',
  });

  it("une liste devient son titre suivi d'un tableau des pages", () => {
    const md = docToMarkdown('Notes', {
      type: 'doc',
      content: [
        {
          type: 'confluenceList',
          attrs: { kind: 'watched', result: { pages: [page('1', 'Guide'), page('2', 'FAQ')] } },
        },
      ],
    });
    expect(md).toContain('**Pages Confluence suivies**');
    expect(md).toContain('| FAQ | Documentation | Léa Dubois | 2026-10-28 |');
  });

  it('une carte devient un aperçu de lien vers la page', () => {
    const md = docToMarkdown('Notes', {
      type: 'doc',
      content: [{ type: 'confluencePage', attrs: { reference: '1', page: page('1', 'Guide') } }],
    });
    expect(md).toContain('[**Guide**](https://acme.atlassian.net/wiki/spaces/DOC/pages/1)');
    expect(md).toContain('Documentation · modifiée par Léa Dubois · le 2026-10-28');
  });
});

describe('contenu des fiches dans les exports (#163)', () => {
  const base = (withContent: boolean) =>
    makePage('database', {
      properties: [{ id: 't', name: 'Nom', type: 'title' }],
      rows: [
        {
          id: 'r1',
          cells: { t: 'Lancement' },
          createdAt: '2026-11-19',
          updatedAt: '2026-11-19',
          ...(withContent && {
            content: {
              type: 'doc',
              content: [
                { type: 'paragraph', content: [{ type: 'text', text: 'Détail de la fiche' }] },
              ],
            },
          }),
        },
        { id: 'r2', cells: { t: 'Suivi' }, createdAt: '2026-11-19', updatedAt: '2026-11-19' },
      ],
      views: [{ id: 'v', type: 'table', name: 'Tableau' }],
      activeViewId: 'v',
    });

  it('ajoute le tableau puis chaque fiche qui a un contenu', async () => {
    const md = await blobText((await exportPage(base(true), 'markdown')).data);
    expect(md).toContain('| Nom |');
    expect(md).toContain('## Lancement');
    expect(md).toContain('Détail de la fiche');
    expect(md).not.toContain('## Suivi');
    const html = await blobText((await exportPage(base(true), 'html')).data);
    expect(html).toMatch(/<h3[^>]*>Lancement<\/h3>/);
    expect(pageToHtml(base(true))).toContain('Détail de la fiche');
    // CSV : le tableau seul.
    const csv = await blobText((await exportPage(base(true), 'csv')).data);
    expect(csv).not.toContain('Détail');
  });

  it('sans contenu de fiche, l’export ne change pas', async () => {
    const before = await blobText((await exportPage(base(false), 'markdown')).data);
    expect(before).not.toContain('##');
  });
});

describe('bullet journal (#113)', () => {
  const entry = (kind: string, state: string, mark: string, text: string) => ({
    type: 'bulletEntry',
    attrs: { kind, state, mark },
    content: [{ type: 'paragraph', content: [{ type: 'text', text }] }],
  });
  const log = {
    type: 'doc',
    content: [
      {
        type: 'bulletLog',
        content: [
          entry('task', 'done', 'priority', 'Appeler Camille'),
          entry('event', 'open', 'none', 'Anniversaire'),
          entry('note', 'cancelled', 'none', 'Idée abandonnée'),
        ],
      },
    ],
  };

  it('Markdown : le signe après le tiret, barré si abandonnée', () => {
    expect(docToMarkdown('Jour', log)).toBe(
      '# Jour\n\n- ✱ × Appeler Camille\n- ○ Anniversaire\n- ~~–~~ Idée abandonnée\n',
    );
  });

  it('HTML : le signe dans la case, l’entrée abandonnée barrée', () => {
    const html = docToHtml('Jour', log);
    expect(html).toContain('<span class="box" aria-hidden="true">✱ ×</span>');
    expect(html).toContain('<li class="task done"><span class="box" aria-hidden="true">–</span>');
  });
});

describe('graphique de tableur dans un document (#20)', () => {
  const doc = (resolved: unknown) => ({
    type: 'doc',
    // Le bouton (#21) n'agit que dans l'application : rien ne sort.
    content: [
      { type: 'actionButton', attrs: { label: 'Bouton secret' } },
      { type: 'sheetChart', attrs: { pageId: 'p', chartId: 'c', resolved } },
    ],
  });

  it('exporte le titre et les données du graphique en tableau', () => {
    const md = docToMarkdown(
      'Rapport',
      doc({
        title: 'CA mensuel',
        data: { labels: ['Janvier', 'Février'], series: [{ name: 'CA', values: [10, 20.5] }] },
      }),
    );
    expect(md).toContain('CA mensuel');
    expect(md).not.toContain('Bouton secret');
    expect(md).toContain('| Janvier | 10 |');
    expect(md).toContain('| Février | 20,5 |');
  });

  it('un graphique introuvable ne laisse rien', () => {
    expect(docToMarkdown('Rapport', doc(null))).not.toContain('|');
  });
});
