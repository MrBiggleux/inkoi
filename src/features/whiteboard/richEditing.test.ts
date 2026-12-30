import type { Command, EditorState } from '@tiptap/pm/state';
import { TextSelection } from '@tiptap/pm/state';
import { describe, expect, it } from 'vitest';
import {
  docRich,
  docText,
  replaceDoc,
  richDoc,
  richState,
  setLink,
  textState,
  toggleCheckAt,
  toggleList,
  toggleMark,
  undo,
} from './richEditing';
import { plainRich, type RichText } from './richText';

/** Un texte dont `[` et `]` marquent la sélection (positions dans tout le document). */
function start(rich: RichText, from: number, to = from): EditorState {
  const state = richState(rich);
  return state.apply(state.tr.setSelection(TextSelection.create(state.doc, from, to)));
}
function run(state: EditorState, ...commands: Command[]): EditorState {
  let next = state;
  for (const command of commands) command(next, (tr) => void (next = next.apply(tr)));
  return next;
}
const runs = (state: EditorState, line = 0) => docRich(state.doc)[line].runs;

describe('conversion', () => {
  it('un aller-retour ne change rien, champs inconnus compris', () => {
    const rich: RichText = [
      { runs: [] },
      {
        list: 'check',
        checked: true,
        extra: { indent: 1 },
        runs: [
          { text: 'a', bold: false, italic: true },
          { text: 'b', strike: true, link: { page: 'p' }, extra: { color: 'teal' } },
        ],
      },
    ];
    expect(docRich(richDoc(rich))).toEqual(rich);
    expect(docText(richDoc(rich)).text).toBe('\nab');
    expect(docText(richDoc(plainRich('a\nb')))).toEqual({ text: 'a\nb', rich: null });
  });
});

describe('styles', () => {
  it('gras : posé puis retiré, et `false` dans un objet déjà en gras', () => {
    const plain = start(plainRich('un mot'), 4, 7);
    const bold = run(plain, toggleMark('bold', false));
    expect(runs(bold)).toEqual([{ text: 'un ' }, { text: 'mot', bold: true }]);
    expect(runs(run(bold, toggleMark('bold', false)))).toEqual([{ text: 'un mot' }]);
    const thin = run(plain, toggleMark('bold', true));
    expect(runs(thin)).toEqual([{ text: 'un ' }, { text: 'mot', bold: false }]);
    expect(runs(run(thin, toggleMark('bold', true)))).toEqual([{ text: 'un mot' }]);
    expect(textState(thin, true)).toMatchObject({ bold: false });
    expect(textState(start(plainRich('a'), 1), true)).toMatchObject({ bold: true });
  });

  it('listes : posées sur chaque ligne choisie, retirées si toutes en sont', () => {
    const both = start(plainRich('a\nb'), 1, 5);
    const listed = run(both, toggleList('bullet'));
    expect(docRich(listed.doc).map((line) => line.list)).toEqual(['bullet', 'bullet']);
    expect(textState(listed, false).list).toBe('bullet');
    expect(docRich(run(listed, toggleList('bullet')).doc).map((line) => line.list)).toEqual([
      undefined,
      undefined,
    ]);
    const checks = run(listed, toggleList('check'));
    expect(docRich(run(checks, toggleCheckAt()).doc)[0].checked).toBe(true);
    expect(toggleCheckAt()(listed)).toBe(false);
  });

  it('lien : sur la sélection, le mot, le lien entier, ou le titre de la page écrit', () => {
    const link = { page: 'p' };
    const word = run(start(plainRich('voir plan ici'), 8), setLink(link));
    expect(runs(word)).toEqual([{ text: 'voir ' }, { text: 'plan', link }, { text: ' ici' }]);
    // Une partie du lien en gras : le curseur le retire tout de même en entier.
    const mixed = start(
      [
        {
          runs: [
            { text: 'le ', link },
            { text: 'plan', bold: true, link },
          ],
        },
      ],
      2,
    );
    expect(textState(mixed, false).link).toEqual(link);
    expect(runs(run(mixed, setLink(null)))).toEqual([
      { text: 'le ' },
      { text: 'plan', bold: true },
    ]);
    expect(runs(run(start(plainRich(''), 1), setLink(link, 'Mon\nplan')))).toEqual([
      { text: 'Mon plan', link },
    ]);
  });
});

describe('texte reçu pendant la frappe', () => {
  it('le curseur reste devant le même caractère, et annuler ne le retire pas', () => {
    let state = start(plainRich('aa bb'), 4);
    state = state.apply(state.tr.insertText('X'));
    const tr = replaceDoc(state, richDoc(plainRich('neuf aa Xbb')))!;
    state = state.apply(tr);
    expect(docText(state.doc).text).toBe('neuf aa Xbb');
    expect(state.selection.from).toBe(10);
    expect(docText(run(state, undo).doc).text).toBe('neuf aa bb');
    expect(replaceDoc(state, state.doc)).toBeNull();
  });

  it('une lettre répétée ne croise pas les deux bouts du changement', () => {
    for (const [from, to] of [
      ['aaa', 'aaaa'],
      ['aaaa', 'aa'],
      ['a\na', 'a\na\na'],
      ['', 'a'],
    ]) {
      const state = richState(plainRich(from));
      const next = state.apply(replaceDoc(state, richDoc(plainRich(to)))!);
      expect(docText(next.doc).text).toBe(to);
    }
  });
});
