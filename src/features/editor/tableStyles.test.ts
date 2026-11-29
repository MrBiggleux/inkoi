// Garde-fou : les règles de tableau de l'éditeur ne visent que ses propres tableaux.
//
// Un document peut contenir le tableau d'une autre fonctionnalité (la vue Tableau d'une base
// intégrée, `.db-table`), rendu lui aussi sous `.prose`. Une règle écrite pour tout `table`, `th`
// ou `td` de `.prose` s'y applique : `table-layout: fixed` écrasait ainsi les colonnes de la vue
// intégrée dans la largeur du document. Les tableaux de l'éditeur sont toujours rendus dans
// `.tableWrapper` : leurs règles passent par là, et les deux tests tiennent les deux bouts.
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { Editor } from '@tiptap/core';
import StarterKit from '@tiptap/starter-kit';
import { afterEach, describe, expect, it, vi } from 'vitest';

// Le stockage (IndexedDB) n'existe pas dans l'environnement de test.
vi.mock('@/lib/backend', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/backend')>()),
  backend: {},
}));

const { tableExtensions } = await import('./blocks');

const SRC = path.resolve(__dirname, '../..');

const editors: Editor[] = [];
afterEach(() => editors.splice(0).forEach((editor) => editor.destroy()));

const cell = (type: string, text: string) => ({
  type,
  content: [{ type: 'paragraph', content: [{ type: 'text', text }] }],
});
const table = {
  type: 'table',
  content: [
    { type: 'tableRow', content: [cell('tableHeader', 'Étape'), cell('tableHeader', 'Qui')] },
    { type: 'tableRow', content: [cell('tableCell', 'Maquette'), cell('tableCell', 'Sofia')] },
  ],
};

describe("tableaux de l'éditeur", () => {
  // Éditeur d'un document, puis éditeur en lecture seule (bloc cité, page en attente).
  it.each([true, false])('rendus dans `.tableWrapper` (modifiable : %s)', (editable) => {
    const editor = new Editor({
      extensions: [StarterKit, ...tableExtensions],
      content: { type: 'doc', content: [table] },
      editable,
    });
    editors.push(editor);
    const tables = [...editor.view.dom.querySelectorAll('table')];
    expect(tables).toHaveLength(1);
    // La structure que visent les règles de `blocks.css`.
    expect(
      editor.view.dom.querySelectorAll('.tableWrapper > table > tbody > tr > th'),
    ).toHaveLength(2);
    expect(
      editor.view.dom.querySelectorAll('.tableWrapper > table > tbody > tr > td'),
    ).toHaveLength(2);
  });
});

/** Feuilles de style de `src`, sous-dossiers compris. */
function stylesheets(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const file = path.join(dir, entry.name);
    if (entry.isDirectory()) return stylesheets(file);
    return entry.name.endsWith('.css') ? [file] : [];
  });
}

/** Sélecteurs d'une liste, séparés aux virgules hors parenthèses (`:is(th, td)` reste entier). */
function splitSelectors(list: string): string[] {
  const selectors: string[] = [];
  let depth = 0;
  let current = '';
  for (const ch of list) {
    if (ch === '(') depth += 1;
    if (ch === ')') depth -= 1;
    if (ch === ',' && depth === 0) {
      selectors.push(current.trim());
      current = '';
    } else current += ch;
  }
  return [...selectors, current.trim()].filter(Boolean);
}

/** Un élément de tableau nommé par sa balise (`.table-menu` ou `[data-type='td']` n'en sont pas). */
const TABLE_ELEMENT = /(^|[\s>+~(,])(table|thead|tbody|tfoot|tr|th|td)(?![\w-])/;

describe('règles de tableau sous `.prose`', () => {
  it('limitées aux tableaux de `.tableWrapper`', () => {
    const leaks = stylesheets(SRC).flatMap((file) => {
      const css = readFileSync(file, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
      return [...css.matchAll(/([^{}]+)\{/g)]
        .flatMap(([, list]) => splitSelectors(list))
        .filter((selector) => selector.includes('.prose') && TABLE_ELEMENT.test(selector))
        .filter((selector) => !selector.includes('.tableWrapper'))
        .map((selector) => `${path.relative(SRC, file)} : ${selector}`);
    });
    expect(leaks).toEqual([]);
  });

  it("le garde-fou reconnaît une règle qui fuirait vers le tableau d'un autre bloc", () => {
    expect(TABLE_ELEMENT.test('.prose table')).toBe(true);
    expect(TABLE_ELEMENT.test('.prose td > p')).toBe(true);
    expect(TABLE_ELEMENT.test('.prose :is(th, td)')).toBe(true);
    expect(TABLE_ELEMENT.test('.prose .table-menu button')).toBe(false);
    expect(TABLE_ELEMENT.test(".prose ul[data-type='taskList']")).toBe(false);
    expect(splitSelectors('.prose :is(th, td), .prose table')).toEqual([
      '.prose :is(th, td)',
      '.prose table',
    ]);
  });
});
