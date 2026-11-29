import { describe, expect, it } from 'vitest';
import { kindInfo, KIND_INFO } from '@/components/kinds';
import { createDemoBackend } from './backend/demo';
import { BackendError } from './backend/errors';
import { currentSchema, emptySchema, isKnownKind, isReadOnlyPage, PAGE_KINDS } from './pageKinds';
import type { PageKind } from './types';

describe('types de page (#94)', () => {
  it('ne connaît que les types générés depuis le cœur', () => {
    expect(PAGE_KINDS).toContain('document');
    expect(Object.keys(KIND_INFO).sort()).toEqual([...PAGE_KINDS].sort());
    expect(isKnownKind('notebook')).toBe(true);
    expect(isKnownKind('slides')).toBe(false);
    // `toString` existe sur tout objet : un type inconnu ne doit pas le trouver.
    expect(isKnownKind('toString')).toBe(false);
  });

  it('met en lecture seule un type inconnu ou un schéma plus récent', () => {
    // Documents et bases : schéma 2 dès qu'ils citent une image en pièce jointe (ADR 0020 §7).
    for (const kind of ['document', 'database'] as const) {
      expect([emptySchema(kind), currentSchema(kind)]).toEqual([1, 2]);
      expect(isReadOnlyPage({ kind, schema: 1 })).toBe(false);
      expect(isReadOnlyPage({ kind, schema: 2 })).toBe(false);
      expect(isReadOnlyPage({ kind, schema: 3 })).toBe(true);
    }
    // Carnets de plusieurs pages (#2) : schéma 2, comme `content::current_schema`.
    expect([emptySchema('notebook'), currentSchema('notebook')]).toEqual([2, 2]);
    expect(isReadOnlyPage({ kind: 'notebook', schema: 2 })).toBe(false);
    expect(isReadOnlyPage({ kind: 'notebook', schema: 3 })).toBe(true);
    // Les autres types n'ont qu'un schéma.
    expect(isReadOnlyPage({ kind: 'diagram', schema: 1 })).toBe(false);
    expect(isReadOnlyPage({ kind: 'diagram', schema: 2 })).toBe(true);
    expect(isReadOnlyPage({ kind: 'slides' as PageKind, schema: 1 })).toBe(true);
  });

  it('donne un nom et une icône génériques à un type inconnu', () => {
    expect(kindInfo('document')).toBe(KIND_INFO.document);
    const unknown = kindInfo('slides');
    expect(unknown.label).toBeTruthy();
    expect(unknown.icon).toBeTruthy();
    expect(kindInfo('constructor')).toBe(unknown);
  });

  it('le moteur de démo refuse comme le cœur', async () => {
    history.replaceState(null, '', '?future');
    const demo = createDemoBackend();
    history.replaceState(null, '', location.pathname);
    await expect(
      demo.createPage({ parentId: null, title: 'x', kind: 'slides' as PageKind }),
    ).rejects.toMatchObject({ code: 'unknownKind', subject: 'slides' });
    const created = await demo.createPage({ parentId: null, title: 'Doc', kind: 'document' });
    expect(created.schema).toBe(1);

    // Page d'une version plus récente (`?future`) : renommée, mais contenu jamais réécrit.
    const before = await demo.getPage('demo-future');
    expect(isReadOnlyPage(before)).toBe(true);
    await expect(demo.updatePage('demo-future', { content: { type: 'doc' } })).rejects.toThrow(
      BackendError,
    );
    const renamed = await demo.updatePage('demo-future', { title: 'Renommée' });
    expect(renamed.title).toBe('Renommée');
    expect(renamed.content).toEqual(before.content);

    // Document et base d'un schéma plus récent : lus, jamais réécrits, par aucun chemin.
    const refused = { code: 'readOnlyContent' };
    const doc = await demo.getPage('demo-future-document');
    expect([doc.kind, isReadOnlyPage(doc)]).toEqual(['document', true]);
    await expect(
      demo.updatePage(doc.id, { content: { type: 'doc', content: [] } }),
    ).rejects.toMatchObject(refused);
    await expect(demo.getDocState(doc.id)).rejects.toMatchObject(refused);
    await expect(demo.saveDoc(doc.id, '', { type: 'doc', content: [] })).rejects.toMatchObject(
      refused,
    );
    const base = await demo.getPage('demo-future-database');
    expect([base.kind, isReadOnlyPage(base)]).toEqual(['database', true]);
    await expect(demo.updatePage(base.id, { content: { rows: [] } })).rejects.toMatchObject(
      refused,
    );
    await expect(demo.setRowContent(base.id, 'r1', null)).rejects.toMatchObject(refused);
    expect(await demo.getRowContent(base.id, 'r1')).not.toBeNull();
    expect((await demo.getPage(doc.id)).content).toEqual(doc.content);
    expect((await demo.getPage(base.id)).content).toEqual(base.content);
  });

  it('le moteur de démo pose le schéma d’une page comme le cœur', async () => {
    const demo = createDemoBackend();
    const image = { type: 'image', attrs: { attachment: 'a1b2c3d4.png' } };
    const text = { type: 'paragraph', content: [{ type: 'text', text: 'Bonjour' }] };
    const created = await demo.createPage({ parentId: null, title: 'Doc', kind: 'document' });
    expect(
      (await demo.updatePage(created.id, { content: { type: 'doc', content: [text] } })).schema,
    ).toBe(1);
    // Par le JSON, puis par l'éditeur ; il ne redescend pas.
    expect(
      (await demo.updatePage(created.id, { content: { type: 'doc', content: [text, image] } }))
        .schema,
    ).toBe(2);
    await demo.updatePage(created.id, { content: { type: 'doc', content: [text] } });
    expect((await demo.getPage(created.id)).schema).toBe(2);
    const typed = await demo.createPage({ parentId: null, title: 'Saisi', kind: 'document' });
    await demo.saveDoc(typed.id, '', { type: 'doc', content: [image] });
    expect((await demo.getPage(typed.id)).schema).toBe(2);
    // Fiche d'une ligne de base.
    const base = await demo.createPage({ parentId: null, title: 'Base', kind: 'database' });
    await demo.updatePage(base.id, {
      content: { properties: [], rows: [{ id: 'r1', cells: {} }], views: [] },
    });
    await demo.setRowContent(base.id, 'r1', { type: 'doc', content: [text] });
    expect((await demo.getPage(base.id)).schema).toBe(1);
    await demo.setRowContent(base.id, 'r1', { type: 'doc', content: [image] });
    expect((await demo.getPage(base.id)).schema).toBe(2);
  });
});
