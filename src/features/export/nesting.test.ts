// Imbrications dans les exports : chaque bloc d'une page imbriquée à trois niveaux se retrouve dans
// chaque format, à sa place (sous son élément de liste, dans sa citation), jamais relu comme du code.
import { Editor } from '@tiptap/core';
import type { Node as EditorNode } from '@tiptap/pm/model';
import { strFromU8, unzipSync } from 'fflate';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { documentExtensions } from '@/features/editor/extensions';
import { docToHtml } from './html';
import { exportPage } from './index';
import { docToMarkdown } from './markdown';
import { docToPdfDefinition } from './pdf';
import { makePage } from './test-fixtures';
import type { PMNode } from './prosemirror';

const p = (text = ''): PMNode => ({
  type: 'paragraph',
  content: text ? [{ type: 'text', text }] : [],
});
const card = (title: string, description?: string): PMNode => ({
  type: 'linkPreview',
  attrs: { url: 'https://dev.exemple.org/library', status: 'ready', title, description },
});
const task = (checked: boolean, ...content: PMNode[]): PMNode => ({
  type: 'taskItem',
  attrs: { checked },
  content,
});
const tasks = (...content: PMNode[]): PMNode => ({ type: 'taskList', content });
const item = (...content: PMNode[]): PMNode => ({ type: 'listItem', content });
const bullets = (...content: PMNode[]): PMNode => ({ type: 'bulletList', content });
const numbered = (...content: PMNode[]): PMNode => ({ type: 'orderedList', content });
const callout = (...content: PMNode[]): PMNode => ({
  type: 'callout',
  attrs: { emoji: '💡' },
  content,
});
const quote = (...content: PMNode[]): PMNode => ({ type: 'blockquote', content });
const code = (text: string): PMNode => ({ type: 'codeBlock', content: [{ type: 'text', text }] });
const details = (title: string, ...content: PMNode[]): PMNode => ({
  type: 'details',
  content: [
    { type: 'detailsSummary', content: [{ type: 'text', text: title }] },
    { type: 'detailsContent', content },
  ],
});
const table = (...cells: string[]): PMNode => ({
  type: 'table',
  content: [
    {
      type: 'tableRow',
      content: cells.map((text) => ({ type: 'tableCell', content: [p(text)] })),
    },
  ],
});

/** La page d'essai : chaque bloc porte un mot unique (`MOTnn`). */
const NESTED: PMNode = {
  type: 'doc',
  content: [
    tasks(
      task(false, p('MOT01 tâche'), p('MOT02 suite de la tâche'), code('MOT03 code')),
      task(
        false,
        p('MOT04 parent'),
        tasks(
          task(false, p(), card('MOT05 carte', 'MOT06 description')),
          task(true, p('MOT07 faite'), callout(p('MOT08 encadré dans une tâche'))),
        ),
      ),
    ),
    callout(
      p('MOT09 encadré'),
      details(
        'MOT10 dépliant',
        p('MOT11 contenu'),
        bullets(item(p('MOT12 puce'), quote(p('MOT13 citation')))),
      ),
      p('MOT14 fin de l’encadré'),
    ),
    details(
      'MOT15 dépliant',
      callout(p('MOT16 encadré dans un dépliant'), tasks(task(false, p('MOT17 tâche')))),
      table('MOT18 cellule', 'MOT19 cellule'),
    ),
    quote(
      p('MOT20 citation'),
      callout(
        p('MOT21 encadré'),
        details('MOT22 dépliant', p('MOT23 niveau trois'), code('MOT24 code')),
      ),
    ),
    numbered(
      item(p('MOT25 un'), details('MOT26 dépliant', p('MOT27 contenu'))),
      item(p('MOT28 deux')),
    ),
    {
      type: 'columns',
      content: [
        { type: 'column', content: [callout(p('MOT29 colonne'))] },
        { type: 'column', content: [details('MOT30 dépliant', p('MOT31 contenu'))] },
      ],
    },
  ],
};
const WORDS = Array.from({ length: 31 }, (_, i) => `MOT${String(i + 1).padStart(2, '0')}`);
const missing = (text: string) => WORDS.filter((word) => !text.includes(word));

describe('page imbriquée : rien ne se perd dans les exports', () => {
  it('Markdown', () => {
    expect(missing(docToMarkdown('Page', NESTED))).toEqual([]);
  });

  it('HTML', () => {
    expect(missing(docToHtml('Page', NESTED))).toEqual([]);
  });

  it('PDF', () => {
    expect(missing(JSON.stringify(docToPdfDefinition('Page', NESTED).content))).toEqual([]);
  });

  it('DOCX', async () => {
    const result = await exportPage(makePage('document', NESTED), 'docx');
    const files = unzipSync(new Uint8Array(await result.data.arrayBuffer()));
    expect(missing(strFromU8(files['word/document.xml']))).toEqual([]);
  });
});

describe('Markdown d’une page imbriquée', () => {
  const md = docToMarkdown('Page', NESTED);

  it('les blocs d’une tâche sont en retrait du marqueur de liste, pas de la case', () => {
    expect(md).toContain(
      [
        '- [ ] MOT01 tâche',
        '',
        '  MOT02 suite de la tâche',
        '',
        '  ```',
        '  MOT03 code',
        '  ```',
        '- [ ] MOT04 parent',
      ].join('\n'),
    );
    expect(md).toContain('  - [x] MOT07 faite\n\n    > 💡 MOT08 encadré dans une tâche');
    // Liste numérotée : le retrait de son marqueur, comme avant.
    expect(md).toContain('1. MOT25 un\n\n   **MOT26 dépliant**');
  });

  it('tâche dont la première ligne est vide au-dessus d’une carte : le lien de la carte sur la ligne', () => {
    expect(md).toContain(
      '  - [ ] [**MOT05 carte**](https://dev.exemple.org/library)\n\n    MOT06 description',
    );
    expect(md).not.toMatch(/- \[ \] *\n/);
  });

  it('relu par l’éditeur : chaque bloc retrouve son conteneur, rien n’est lu comme du code', () => {
    const outline = (node: EditorNode): string =>
      node.isTextblock
        ? `${node.type.name}${node.textContent ? `"${node.textContent}"` : ''}`
        : node.isLeaf
          ? node.type.name
          : `${node.type.name}(${Array.from({ length: node.childCount }, (_, i) => outline(node.child(i))).join(' ')})`;
    const editor = new Editor({ extensions: documentExtensions('D') });
    editor.commands.setContent(md, { contentType: 'markdown' });
    const read = Array.from({ length: editor.state.doc.childCount }, (_, i) =>
      outline(editor.state.doc.child(i)),
    );
    editor.destroy();
    expect(read[1]).toBe(
      'taskList(' +
        'taskItem(paragraph"MOT01 tâche" paragraph"MOT02 suite de la tâche" codeBlock"MOT03 code") ' +
        'taskItem(paragraph"MOT04 parent" taskList(' +
        'taskItem(paragraph"MOT05 carte" paragraph"MOT06 description") ' +
        'taskItem(paragraph"MOT07 faite" blockquote(paragraph"💡 MOT08 encadré dans une tâche")))))',
    );
    expect(read[2]).toBe(
      'blockquote(paragraph"💡 MOT09 encadré" paragraph"MOT10 dépliant" paragraph"MOT11 contenu" ' +
        'bulletList(listItem(paragraph"MOT12 puce" blockquote(paragraph"MOT13 citation"))) ' +
        'paragraph"MOT14 fin de l’encadré")',
    );
    expect(read[6]).toBe(
      'blockquote(paragraph"MOT20 citation" blockquote(paragraph"💡 MOT21 encadré" ' +
        'paragraph"MOT22 dépliant" paragraph"MOT23 niveau trois" codeBlock"MOT24 code"))',
    );
    // Seuls les deux blocs de code de la page sont du code.
    expect(read.join(' ').match(/codeBlock/g)).toHaveLength(2);
  });
});

describe('aller-retour : importé par le cœur, puis exporté', () => {
  /** Cas partagé avec `notion/markdown.rs` : le Markdown d'un export Notion et ce que le cœur en fait. */
  const imported = JSON.parse(
    readFileSync(
      resolve(process.cwd(), 'crates/inkoi-core/tests/fixtures/nesting_import.json'),
      'utf8',
    ),
  ) as { markdown: string; content: PMNode[] };
  const page: PMNode = { type: 'doc', content: imported.content };
  const TEXTS = [
    'Vérifier le démarrage',
    'Library (DEV)',
    'Suivi du déploiement',
    'Journal',
    'Ligne du journal',
    'Avant de publier',
    'Vérifications',
    'STAGING',
    'Certificat à renouveler',
    'Fin de l',
    'Notes de version',
    'Prévenir le support',
    'Citation',
    'Dans la citation',
    'Au fond',
    'Exemple de bloc dépliant',
    'Code cité',
    'Contenu du code',
    'Encadré en code',
  ];
  const lost = (text: string) => TEXTS.filter((part) => !text.includes(part));

  it('le contenu importé garde ses imbrications', () => {
    expect(imported.content.map((block) => block.type)).toEqual([
      'taskList',
      'callout',
      'details',
      'blockquote',
      'bulletList',
    ]);
  });

  it('Markdown : chaque bloc sous son élément de liste, dans son encadré ou sa citation', () => {
    const md = docToMarkdown('Page', page);
    expect(lost(md)).toEqual([]);
    expect(md).toContain(
      [
        '- [ ] Vérifier le démarrage',
        '  - [ ] [Library (DEV)](https://dev.exemple.org/library)',
        '  - [x] Suivi du déploiement',
        '',
        '    **Journal**',
        '',
        '    Ligne du journal',
      ].join('\n'),
    );
    expect(md).toContain('> - STAGING\n>\n>   > ⚠️ Certificat à renouveler');
    expect(md).toContain('> Citation\n>\n> **Dans la citation**\n>\n> Au fond');
  });

  it('HTML, PDF et DOCX : tous les textes y sont', async () => {
    expect(lost(docToHtml('Page', page))).toEqual([]);
    expect(lost(JSON.stringify(docToPdfDefinition('Page', page).content))).toEqual([]);
    const result = await exportPage(makePage('document', page), 'docx');
    const files = unzipSync(new Uint8Array(await result.data.arrayBuffer()));
    expect(lost(strFromU8(files['word/document.xml']))).toEqual([]);
  });
});

describe('aller-retour : exporté, puis relu par le cœur et par l’éditeur', () => {
  /** Cas partagé avec `notion/markdown.rs` (`tete_vide_exportee_relue_dans_sa_tache`). */
  const exported = JSON.parse(
    readFileSync(
      resolve(process.cwd(), 'crates/inkoi-core/tests/fixtures/nesting_export.json'),
      'utf8',
    ),
  ) as { content: PMNode[]; markdown: string; outline: string[] };

  it('tâche à première ligne vide devant une sous-liste, une citation, du code, un encadré : la case seule sur sa ligne', () => {
    // Avant : « - [ ] - [ ] Sous-tâche », relu comme une tâche dont le texte est « - [ ] Sous-tâche ».
    const md = docToMarkdown('Page', { type: 'doc', content: exported.content });
    expect(md).toBe(`# Page\n\n${exported.markdown}\n`);
    expect(md).not.toMatch(/\[[ x]\] (?:- |> |```)/);
  });

  it('relu par l’éditeur comme par le cœur', () => {
    const outline = (node: EditorNode): string =>
      node.isTextblock
        ? `${node.type.name}"${node.textContent}"`
        : node.isLeaf
          ? node.type.name
          : `${node.type.name}(${Array.from({ length: node.childCount }, (_, i) => outline(node.child(i))).join(' ')})`;
    const editor = new Editor({ extensions: documentExtensions('D') });
    editor.commands.setContent(exported.markdown, { contentType: 'markdown' });
    const read = outline(editor.state.doc.child(0));
    expect(() => editor.state.doc.check()).not.toThrow();
    editor.destroy();
    expect([read]).toEqual(exported.outline);
  });

  it('un saut de page, écrit en HTML, reste sur la ligne de la case (limite connue : il n’est pas relu)', () => {
    const md = docToMarkdown('Page', {
      type: 'doc',
      content: [tasks(task(false, p(), { type: 'pageBreak' }))],
    });
    expect(md).toBe('# Page\n\n- [ ] <div style="break-after: page"></div>\n');
  });

  it('une puce à première ligne vide garde sa sous-liste sur la ligne (relue telle quelle)', () => {
    const md = docToMarkdown('Page', {
      type: 'doc',
      content: [bullets(item(p(), bullets(item(p('Sous')))))],
    });
    expect(md).toBe('# Page\n\n- - Sous\n');
  });
});
