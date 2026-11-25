import { describe, expect, it } from 'vitest';
import { lightRows, notesToDoc, rowPreview } from './rowContent';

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
});
