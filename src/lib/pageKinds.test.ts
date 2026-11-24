import { describe, expect, it } from 'vitest';
import { kindInfo, KIND_INFO } from '@/components/kinds';
import { createDemoBackend } from './backend/demo';
import { BackendError } from './backend/errors';
import {
  CURRENT_SCHEMA,
  currentSchema,
  isKnownKind,
  isReadOnlyPage,
  PAGE_KINDS,
} from './pageKinds';
import type { PageKind } from './types';

describe('types de page (#94)', () => {
  it('ne connaît que les types générés depuis le cœur', () => {
    expect(PAGE_KINDS).toContain('document');
    expect(Object.keys(KIND_INFO).sort()).toEqual([...PAGE_KINDS].sort());
    expect(isKnownKind('notebook')).toBe(true);
    expect(isKnownKind('dashboard')).toBe(false);
    // `toString` existe sur tout objet : un type inconnu ne doit pas le trouver.
    expect(isKnownKind('toString')).toBe(false);
  });

  it('met en lecture seule un type inconnu ou un schéma plus récent', () => {
    expect(isReadOnlyPage({ kind: 'document', schema: CURRENT_SCHEMA })).toBe(false);
    expect(isReadOnlyPage({ kind: 'document', schema: CURRENT_SCHEMA + 1 })).toBe(true);
    // Carnets de plusieurs pages (#2) : schéma 2, comme `content::current_schema`.
    expect(currentSchema('notebook')).toBe(2);
    expect(isReadOnlyPage({ kind: 'notebook', schema: 2 })).toBe(false);
    expect(isReadOnlyPage({ kind: 'notebook', schema: 3 })).toBe(true);
    expect(isReadOnlyPage({ kind: 'dashboard' as PageKind, schema: 1 })).toBe(true);
  });

  it('donne un nom et une icône génériques à un type inconnu', () => {
    expect(kindInfo('document')).toBe(KIND_INFO.document);
    const unknown = kindInfo('dashboard');
    expect(unknown.label).toBeTruthy();
    expect(unknown.icon).toBeTruthy();
    expect(kindInfo('constructor')).toBe(unknown);
  });

  it('le moteur de démo refuse comme le cœur', async () => {
    history.replaceState(null, '', '?future');
    const demo = createDemoBackend();
    history.replaceState(null, '', location.pathname);
    await expect(
      demo.createPage({ parentId: null, title: 'x', kind: 'dashboard' as PageKind }),
    ).rejects.toMatchObject({ code: 'unknownKind', subject: 'dashboard' });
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
  });
});
