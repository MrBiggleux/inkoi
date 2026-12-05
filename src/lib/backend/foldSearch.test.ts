import { describe, expect, it } from 'vitest';
import { createDemoBackend } from './demo';
import { MARK_END, MARK_START } from '../searchText';
import { foldSuite } from '@/test/foldSuite';

/*
 * Le moteur de démonstration cherche avec la règle du cœur (#520) : suite `fold_cases.json`, lue
 * aussi par `fold_shared_finds_in_search_and_row_titles` et
 * `fold_shared_highlights_fall_on_the_found_word` (`search.rs`). Mêmes trois endroits : le texte
 * d'un bloc, le titre d'une page, le titre d'une ligne (recherche globale et « [[ »).
 */

const paragraph = (text: string) => ({
  type: 'doc',
  content: [{ type: 'paragraph', content: [{ type: 'text', text }] }],
});

const titledBase = (title: string) => ({
  properties: [{ id: 't', name: 'Nom', type: 'title' }],
  rows: [{ id: 'r0', cells: { t: title } }],
  views: [],
});

describe('moteur de démonstration : suite du repli partagée avec le cœur (#520)', () => {
  it.each(foldSuite.finds)('trouve : $name', async ({ query, text, found }) => {
    const demo = createDemoBackend();
    const doc = await demo.createPage({ parentId: null, title: 'Page', kind: 'document' });
    await demo.updatePage(doc.id, { content: paragraph(text) });
    const titled = await demo.createPage({ parentId: null, title: text, kind: 'document' });
    const base = await demo.createPage({ parentId: null, title: 'Base', kind: 'database' });
    await demo.updatePage(base.id, { content: titledBase(text) });

    const hits = (await demo.searchPages(query, 1000)).map((hit) => `${hit.pageId}/${hit.block}`);
    expect(hits.includes(`${doc.id}/b0`), 'bloc').toBe(found);
    expect(hits.includes(`${titled.id}/`), 'titre').toBe(found);
    expect(hits.includes(`${base.id}/r:r0`), 'ligne').toBe(found);
    // « [[ » propose la ligne.
    const rows = (await demo.searchRows(query, 1000)).filter((hit) => hit.pageId === base.id);
    expect(
      rows.map((hit) => hit.rowId),
      '« [[ »',
    ).toEqual(found ? ['r0'] : []);
  });

  it.each(foldSuite.highlights)('surligne : $name', async ({ query, text, words }) => {
    const demo = createDemoBackend();
    const doc = await demo.createPage({ parentId: null, title: 'Page', kind: 'document' });
    await demo.updatePage(doc.id, { content: paragraph(text) });
    const hit = (await demo.searchPages(query, 1000)).find((h) => h.pageId === doc.id);
    // Le mot trouvé est marqué en entier, même quand il n'a pas la longueur de la saisie.
    expect(hit?.snippet.replace(MARK_START, '[').replace(MARK_END, ']')).toBe(words);
  });
});
