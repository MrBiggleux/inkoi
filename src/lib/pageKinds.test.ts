import { describe, expect, it } from 'vitest';
import { kindInfo, KIND_INFO } from '@/components/kinds';
import { createDemoBackend } from './backend/demo';
import { BackendError } from './backend/errors';
import {
  currentSchema,
  drawnSchema,
  emptySchema,
  isKnownKind,
  isReadOnlyPage,
  isWritableByCore,
  PAGE_KINDS,
} from './pageKinds';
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
    // Carnets de plusieurs pages (#2) : un carnet neuf naît au schéma 2 ; le 3 vient avec une
    // page de taille propre (ADR 0022 §4), comme `content::current_schema`.
    expect([emptySchema('notebook'), currentSchema('notebook')]).toEqual([2, 3]);
    expect(isReadOnlyPage({ kind: 'notebook', schema: 2 })).toBe(false);
    expect(isReadOnlyPage({ kind: 'notebook', schema: 4 })).toBe(true);
    // Les autres types n'ont qu'un schéma.
    expect(isReadOnlyPage({ kind: 'diagram', schema: 1 })).toBe(false);
    expect(isReadOnlyPage({ kind: 'diagram', schema: 2 })).toBe(true);
    expect(isReadOnlyPage({ kind: 'slides' as PageKind, schema: 1 })).toBe(true);
  });

  // ADR 0022, lot 2 : l'interface dessine chaque page de carnet à sa taille (`pageSize`). La
  // lecture seule posée entre les lots 1 et 2 (§4) est levée : le carnet au schéma 3 s'ouvre dans
  // son éditeur, comme le cœur sait l'écrire.
  it('ouvre dans son éditeur un carnet au schéma 3, dont une page porte sa taille', () => {
    expect([drawnSchema('notebook'), currentSchema('notebook')]).toEqual([3, 3]);
    for (const schema of [2, 3]) {
      expect(isReadOnlyPage({ kind: 'notebook', schema })).toBe(false);
      expect(isWritableByCore({ kind: 'notebook', schema })).toBe(true);
    }
    // Un schéma que ni le cœur ni l'interface ne connaissent reste en lecture seule.
    expect(isReadOnlyPage({ kind: 'notebook', schema: 4 })).toBe(true);
    expect(isWritableByCore({ kind: 'notebook', schema: 4 })).toBe(false);
    // Tableau blanc (ADR 0023) : connu du cœur au lot W1.1, sans vue jusqu'au lot W1.2, qui la
    // lui donne. Son schéma 1 s'ouvre dans son canevas ; un schéma plus récent, en lecture seule.
    expect([drawnSchema('whiteboard'), currentSchema('whiteboard')]).toEqual([1, 1]);
    expect(isReadOnlyPage({ kind: 'whiteboard', schema: 1 })).toBe(false);
    expect(isWritableByCore({ kind: 'whiteboard', schema: 1 })).toBe(true);
    expect(isReadOnlyPage({ kind: 'whiteboard', schema: 2 })).toBe(true);
    // Tous les types, carnet et tableau compris : l'interface dessine tout ce que le cœur sait
    // écrire, et rien de plus. Plus aucun type n'est en retard.
    for (const kind of PAGE_KINDS) {
      expect(drawnSchema(kind)).toBe(currentSchema(kind));
      for (const schema of [1, 2, 3, 4])
        expect(isReadOnlyPage({ kind, schema })).toBe(!isWritableByCore({ kind, schema }));
    }
    expect(isWritableByCore({ kind: 'slides' as PageKind, schema: 1 })).toBe(false);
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

  it('le moteur de démo pose le schéma 3 d’un carnet à page de taille propre', async () => {
    const demo = createDemoBackend();
    const stroke = { id: 's1', tool: 'pen', color: '#23324d', size: 3, points: [] };
    const size = { width: 841.89, height: 595.28 };
    const created = await demo.createPage({ parentId: null, title: 'Carnet', kind: 'notebook' });
    expect(created.schema).toBe(2);
    const plain = { paper: 'dotted', pages: [{ id: 'p1', strokes: [stroke] }, { id: 'p2' }] };
    expect((await demo.updatePage(created.id, { content: plain })).schema).toBe(2);
    // La page arrive sans ses tracés (une autre page est enregistrée) : sa taille compte.
    const sized = {
      paper: 'dotted',
      pages: [
        { id: 'p1', strokeCount: 1 },
        { id: 'p2', size, strokes: [stroke] },
      ],
    };
    const written = await demo.updatePage(created.id, { content: sized });
    expect(written.schema).toBe(3);
    // Le moteur l'écrit encore, comme le cœur, et l'interface ouvre son éditeur (lot 2).
    expect([isWritableByCore(written), isReadOnlyPage(written)]).toEqual([true, false]);
    // `size` est gardé tel quel, page allégée comprise ; les tracés de l'autre page aussi.
    expect(written.content).toMatchObject({ pages: [{ id: 'p1' }, { id: 'p2', size }] });
    expect((await demo.getPage(created.id)).content).toMatchObject({
      pages: [
        { id: 'p1', strokes: [stroke] },
        { id: 'p2', size, strokeCount: 1 },
      ],
    });
    // Taille retirée : le schéma ne redescend pas.
    await demo.updatePage(created.id, { content: plain });
    expect((await demo.getPage(created.id)).schema).toBe(3);
  });
});
