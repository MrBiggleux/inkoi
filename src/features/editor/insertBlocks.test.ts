import { Editor } from '@tiptap/core';
import { afterEach, describe, expect, it } from 'vitest';
import { documentExtensions } from './extensions';
import { insertById, insertTableSized, prepareSlot } from './insertBlocks';

let editor: Editor | null = null;
afterEach(() => editor?.destroy());

const open = (content: Record<string, unknown>) => {
  editor = new Editor({ extensions: documentExtensions('page'), content });
  return editor;
};
type Json = { type?: string; text?: string; attrs?: Record<string, unknown>; content?: Json[] };
const blocks = (e: Editor) => (e.getJSON() as Json).content ?? [];
const types = (e: Editor) => blocks(e).map((n) => n.type);
const para = (text: string) => ({ type: 'paragraph', content: [{ type: 'text', text }] });

describe('panneau « Insérer » (#316)', () => {
  it('insère dans une nouvelle ligne : le bloc du curseur reste tel quel', () => {
    const e = open({ type: 'doc', content: [para('Un'), para('Deux')] });
    e.commands.setTextSelection(2);
    insertById(e, 'heading1');
    expect(types(e).slice(0, 3)).toEqual(['paragraph', 'heading', 'paragraph']);
    expect(blocks(e)[0].content?.[0].text).toBe('Un');
  });

  it('reprend la ligne vide du curseur', () => {
    const e = open({ type: 'doc', content: [para('Un'), { type: 'paragraph' }] });
    e.commands.setTextSelection(e.state.doc.content.size - 1);
    expect(prepareSlot(e)).toBe(e.state.selection.from);
    expect(types(e)).toEqual(['paragraph', 'paragraph']);
  });

  it('dépôt entre deux blocs, séparateurs stylés et saut de page', () => {
    const e = open({ type: 'doc', content: [para('Un'), para('Deux')] });
    const between = e.state.doc.child(0).nodeSize;
    insertById(e, 'dividerDots', between);
    const json = blocks(e);
    expect(json[1]).toMatchObject({ type: 'horizontalRule', attrs: { variant: 'dots' } });
    expect(json.at(-1)?.content?.[0]?.text ?? json.at(-2)?.content?.[0]?.text).toBe('Deux');
    insertById(e, 'pageBreak', 0);
    expect(types(e)[0]).toBe('pageBreak');
  });

  it('tableau de la taille choisie dans la grille', () => {
    const e = open({ type: 'doc', content: [para('Un')] });
    e.commands.setTextSelection(2);
    insertTableSized(e, 2, 4);
    const table = blocks(e).find((n) => n.type === 'table');
    expect(table?.content).toHaveLength(2);
    expect(table?.content?.[0].content).toHaveLength(4);
  });
});
