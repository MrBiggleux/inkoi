import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { createDemoBackend } from './backend/demo';
import { MARK_END, MARK_START, searchBlocks, type SearchBlock } from './searchText';

/** Suite de cas partagée avec le cœur (`search.rs`, #5) : mêmes blocs, même texte. */
const suite = JSON.parse(
  readFileSync(
    resolve(process.cwd(), 'crates/inkoi-core/tests/fixtures/search_cases.json'),
    'utf8',
  ),
) as Record<
  'document' | 'database' | 'project' | 'whiteboard',
  { content: unknown; expected: SearchBlock[] }
>;

describe('recherche plein texte (#5)', () => {
  it('découpe les documents et les bases comme le cœur', () => {
    expect(searchBlocks('document', suite.document.content)).toEqual(suite.document.expected);
    expect(searchBlocks('database', suite.database.content)).toEqual(suite.database.expected);
    expect(searchBlocks('project', suite.project.content)).toEqual(suite.project.expected);
    expect(searchBlocks('whiteboard', suite.whiteboard.content)).toEqual(suite.whiteboard.expected);
    expect(searchBlocks('notebook', suite.document.content)).toEqual([]);
  });

  it('le moteur de démo cherche sans accents, le dernier mot en début de mot', async () => {
    const demo = createDemoBackend();
    const page = await demo.createPage({ parentId: null, title: 'Compte rendu', kind: 'document' });
    await demo.updatePage(page.id, { content: suite.document.content });
    const [hit] = await demo.searchPages('reunion equi');
    expect(hit).toMatchObject({ pageId: page.id, block: 'b0' });
    expect(hit.snippet).toContain(`${MARK_START}Réunion${MARK_END}`);
    expect((await demo.searchPages('compte')).map((h) => h.block)).toContain('');
    expect(await demo.searchPages('  ')).toEqual([]);
  });
});
