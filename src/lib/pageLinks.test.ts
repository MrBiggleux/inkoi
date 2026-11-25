import { describe, expect, it } from 'vitest';
import { createDemoBackend } from './backend/demo';
import { issueTarget, linkedIssues, linkedPageIds } from './pageLinks';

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
