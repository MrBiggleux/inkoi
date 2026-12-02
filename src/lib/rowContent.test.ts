import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { firstImage } from '@/features/database/cardImage';
import { lightRows, notesToDoc, rowPreview } from './rowContent';

/** Suite partagée avec le cœur (`db_rows::preview`) : première image du contenu, pour la carte. */
const IMAGE_CASES = JSON.parse(
  readFileSync(
    resolve(process.cwd(), 'crates/inkoi-core/tests/fixtures/row_preview_image_cases.json'),
    'utf8',
  ),
) as { cases: { name: string; content: unknown; longSrc?: number; image: string | true | null }[] };

describe('contenu riche des lignes (#163)', () => {
  it('donne le même aperçu que le cœur (db_rows.rs)', () => {
    const rich = {
      type: 'doc',
      content: [
        {
          type: 'paragraph',
          content: [
            { type: 'text', text: 'Appeler ' },
            { type: 'text', text: 'le client' },
          ],
        },
        {
          type: 'taskList',
          content: [
            { type: 'taskItem', attrs: { checked: true }, content: [{ type: 'paragraph' }] },
            { type: 'taskItem', attrs: { checked: false }, content: [{ type: 'paragraph' }] },
          ],
        },
        {
          type: 'jiraIssue',
          attrs: {
            reference: 'INK-7',
            issue: { key: 'INK-7', status: { name: 'En cours', category: 'indeterminate' } },
          },
        },
        {
          type: 'githubIssue',
          attrs: {
            reference: 'acme/api#3',
            issue: { state: 'closed', stateReason: 'not-planned' },
          },
        },
        { type: 'githubIssue', attrs: { reference: 'acme/api#4', issue: null } },
      ],
    };
    expect(rowPreview(rich)).toEqual({
      tasks: [1, 2],
      tickets: [
        { kind: 'jira', key: 'INK-7', status: 'En cours', category: 'indeterminate' },
        { kind: 'github', key: 'acme/api#3', status: 'not-planned', category: 'new' },
        { kind: 'github', key: 'acme/api#4', status: null, category: null },
      ],
      text: 'Appeler le client',
    });
    expect(rowPreview({ type: 'doc', content: [{ type: 'paragraph' }] })).toBeNull();
  });

  it('convertit les notes en paragraphes, sans rien perdre', () => {
    expect(notesToDoc('Première ligne\n\nTroisième')).toEqual({
      type: 'doc',
      content: [
        { type: 'paragraph', content: [{ type: 'text', text: 'Première ligne' }] },
        { type: 'paragraph' },
        { type: 'paragraph', content: [{ type: 'text', text: 'Troisième' }] },
      ],
    });
  });

  it('remplace le contenu des lignes par leur aperçu', () => {
    const base = {
      properties: [],
      rows: [
        { id: 'a', cells: {} },
        { id: 'b', cells: {}, content: notesToDoc('Note') },
      ],
      views: [],
    };
    expect(lightRows(base).rows).toEqual([
      { id: 'a', cells: {} },
      { id: 'b', cells: {}, preview: { text: 'Note' } },
    ]);
  });

  it.each(IMAGE_CASES.cases)('image de l’aperçu, comme le cœur : $name', (c) => {
    const content = c.longSrc
      ? JSON.parse(JSON.stringify(c.content).replace('LONGUE', 'a'.repeat(c.longSrc)))
      : c.content;
    const image = rowPreview(content)?.image ?? null;
    if (c.image === '$src') {
      expect(image).toBe(JSON.stringify(content).match(/"src":"([^"]*)"/)![1]);
      expect((image as string).length).toBe(2048);
    } else expect(image).toEqual(c.image);
    // La carte qui lit le contenu (`image: true`) trouve la même image que l'aperçu.
    const first = firstImage(content);
    if (typeof image === 'string') expect(first).toBe(image);
    if (image === null) expect(first).toBeNull();
    if (image === true) expect(first).toMatch(/^(data:|https:)/i);
  });
});
