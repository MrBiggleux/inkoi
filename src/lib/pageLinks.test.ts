import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { createDemoBackend } from './backend/demo';
import {
  citingPages,
  extractLinks,
  issueTarget,
  linkedIssues,
  linkedPageIds,
  linkSources,
  type LinkSource,
} from './pageLinks';

const mention = (pageId: string) => ({ type: 'pageMention', attrs: { pageId, title: 'x' } });
const doc = (...nodes: unknown[]) => ({
  type: 'doc',
  content: [{ type: 'paragraph', content: nodes }],
});

describe('rétroliens (#96)', () => {
  it('trouve mentions et blocs « page », même imbriqués', () => {
    const content = {
      type: 'doc',
      content: [
        { type: 'pageLink', attrs: { pageId: 'b' } },
        { type: 'columns', content: [{ type: 'column', content: [doc(mention('c'))] }] },
        { type: 'pageMention', attrs: { pageId: 3 } },
      ],
    };
    expect([...linkedPageIds(content)].sort()).toEqual(['b', 'c']);
    expect(linkedPageIds(null).size).toBe(0);
  });

  it('le moteur de démo répond comme l’index du cœur', async () => {
    const demo = createDemoBackend();
    const create = (title: string) => demo.createPage({ parentId: null, title, kind: 'document' });
    const target = await create('Cible');
    const a = await create('A');
    const b = await create('B');
    await demo.updatePage(b.id, { content: doc(mention(target.id), mention(b.id)) });
    await demo.updatePage(a.id, { content: doc(mention(target.id)) });
    expect(await demo.backlinks(target.id)).toEqual([a.id, b.id]);
    // Une page qui se cite n'est pas son propre rétrolien ; une mention retirée disparaît.
    expect(await demo.backlinks(b.id)).toEqual([]);
    await demo.updatePage(a.id, { content: doc() });
    expect(await demo.backlinks(target.id)).toEqual([b.id]);
  });
});

describe('issues GitHub citées (C3.6), comme links.rs', () => {
  it('cible en minuscules, documents et lignes de base', () => {
    expect(issueTarget(' Acme/API.rs#42 ')).toBe('github:acme/api.rs#42');
    for (const bad of ['acme/api', 'acme#4', 'acme/api#0', 'a b/c#1'])
      expect(issueTarget(bad), bad).toBeNull();
    const issue = (reference: string) => ({ type: 'githubIssue', attrs: { reference } });
    expect([
      ...linkedIssues('document', {
        type: 'doc',
        content: [issue('acme/api#42'), issue('Acme/Api#42'), issue('')],
      }),
    ]).toEqual(['github:acme/api#42']);
    const base = {
      rows: [{ id: 'r1', content: { type: 'doc', content: [issue('acme/api#7')] } }, { id: 'r2' }],
    };
    expect([...linkedIssues('database', base)]).toEqual(['github:acme/api#7']);
    expect(linkedIssues('notebook', base).size).toBe(0);
  });
});

/** Suite partagée avec le cœur (`links.rs`, `shared_cases_match_the_demo_engine`). */
const suite = JSON.parse(
  readFileSync(resolve(process.cwd(), 'crates/inkoi-core/tests/fixtures/links_cases.json'), 'utf8'),
) as {
  pages: { id: string; kind: string; position: number; content: unknown }[];
  backlinks: { target: string; expected: string[] }[];
  sources: { name: string; target: string; row: string | null; expected: LinkSource[] }[];
};

describe('liens à la précision de la ligne (ADR 0021 §5), comme links.rs', () => {
  it('lit la ligne visée par une mention ou un bloc « page », pas par une citation de bloc', () => {
    const content = {
      type: 'doc',
      content: [
        doc({ type: 'pageMention', attrs: { pageId: 'base', rowId: 'r1' } }, mention('base'), {
          type: 'pageMention',
          attrs: { pageId: 'autre', rowId: '' },
        }),
        { type: 'pageLink', attrs: { pageId: 'base', rowId: 'r2' } },
        { type: 'blockRef', attrs: { pageId: 'page', blockId: 'b', rowId: 'r9' } },
      ],
    };
    expect(
      extractLinks('document', content).map((l) => `${l.target}/${l.targetRow} ${l.kind}`),
    ).toEqual([
      'base/r1 pageMention',
      'base/ pageMention',
      'autre/ pageMention',
      'base/r2 pageLink',
      'page/ blockRef',
    ]);
    // Citer une ligne n'est pas citer sa base.
    expect([...linkedPageIds(content)].sort()).toEqual(['autre', 'base', 'page']);
    expect([
      ...linkedPageIds(doc({ type: 'pageMention', attrs: { pageId: 'base', rowId: 'r1' } })),
    ]).toEqual([]);
  });

  it.each(suite.backlinks)('pages qui citent $target', ({ target, expected }) => {
    expect(citingPages(suite.pages, target)).toEqual(expected);
  });

  it.each(suite.sources)('$name', ({ target, row, expected }) => {
    expect(linkSources(suite.pages, target, row)).toEqual(expected);
  });

  it('le moteur de démo nomme la ligne qui cite, et lit le libellé d’une ligne citée', async () => {
    const demo = createDemoBackend();
    const target = await demo.createPage({ parentId: null, title: 'Cible', kind: 'document' });
    const base = await demo.createPage({ parentId: null, title: 'Lectures', kind: 'database' });
    await demo.updatePage(base.id, {
      content: {
        properties: [
          { id: 'n', name: 'Auteur', type: 'text' },
          { id: 't', name: 'Titre', type: 'title' },
        ],
        rows: [
          { id: 'r1', icon: '🦊', cells: { t: 'Sido', n: 'Colette' } },
          { id: 'r2', cells: { t: 'Chéri', n: 'Colette' }, content: doc(mention(target.id)) },
          { id: 'r3', cells: { t: '', n: 'Anonyme' } },
        ],
        views: [],
      },
    });
    await demo.updatePage(target.id, {
      content: doc({ type: 'pageMention', attrs: { pageId: base.id, rowId: 'r1' } }),
    });
    expect(await demo.backlinks(target.id)).toEqual([base.id]);
    expect(await demo.linkSources(target.id)).toEqual([{ pageId: base.id, rowId: 'r2' }]);
    expect(await demo.linkSources(base.id, 'r1')).toEqual([{ pageId: target.id }]);
    expect(await demo.linkSources(base.id)).toEqual([]);
    // Le contenu d'une fiche écrit seul (`setRowContent`) : sa ligne devient une source.
    await demo.setRowContent(base.id, 'r3', doc(mention(target.id)));
    expect(await demo.linkSources(target.id)).toEqual([
      { pageId: base.id, rowId: 'r2' },
      { pageId: base.id, rowId: 'r3' },
    ]);

    expect(
      await demo.rowLabels([
        { pageId: base.id, rowId: 'r2' },
        { pageId: base.id, rowId: 'absente' },
        { pageId: base.id, rowId: 'r1' },
        { pageId: target.id, rowId: 'r1' },
        { pageId: base.id, rowId: 'r3' },
      ]),
    ).toEqual([{ title: 'Chéri' }, null, { title: 'Sido', icon: '🦊' }, null, { title: '' }]);

    // « [[ » : les lignes dont le titre porte ce qui est tapé (suite `row_search_cases.json`) ;
    // une cellule ne compte pas.
    expect(await demo.searchRows('colette')).toEqual([]);
    expect(await demo.searchRows('ch')).toEqual([{ pageId: base.id, rowId: 'r2', title: 'Chéri' }]);
    expect(await demo.searchRows('sid')).toEqual([
      { pageId: base.id, rowId: 'r1', title: 'Sido', icon: '🦊' },
    ]);
    expect(await demo.searchRows('  ')).toEqual([]);
  });
});

describe('liens d’un tableau blanc (issue 703)', () => {
  const run = (page: unknown) => ({ runs: [{ text: 'x', link: { page } }] });
  it('les pages citées par le texte d’un objet, chacune une fois', () => {
    const items = [
      { id: 'a', type: 'note', rich: [run('p'), run('q')] },
      {
        id: 'b',
        type: 'text',
        rich: [run('p'), { runs: [{ text: 'x', link: { url: 'https://a.fr' } }] }],
      },
      { id: 'c', type: 'frame', rich: [run('non')] },
      { id: 'd', type: 'shape', rich: 'abîmé' },
      { id: 'e', type: 'shape', rich: [null, { runs: 3 }, run(4), run('')] },
      null,
    ];
    expect(extractLinks('whiteboard', { items })).toEqual(
      ['p', 'q'].map((target) => ({
        sourceRow: '',
        target,
        targetRow: '',
        kind: 'whiteboardLink',
      })),
    );
    expect(extractLinks('whiteboard', null)).toEqual([]);
  });
});
