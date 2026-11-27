import { Editor } from '@tiptap/core';
import { afterEach, describe, expect, it } from 'vitest';
import { blockIds } from './blockRefs';
import { documentExtensions } from './extensions';

let editor: Editor | null = null;
afterEach(() => editor?.destroy());

const cited = {
  type: 'paragraph',
  attrs: { blockId: 'abc123' },
  content: [{ type: 'text', text: 'Cité' }],
};
const open = () => {
  editor = new Editor({
    extensions: documentExtensions('page'),
    content: { type: 'doc', content: [cited, { type: 'paragraph' }] },
  });
  return editor;
};
const ids = (e: Editor) => {
  const found: (string | null)[] = [];
  e.state.doc.forEach((node) => found.push((node.attrs.blockId as string | null) ?? null));
  return found;
};

describe('identifiant des blocs cités (#21)', () => {
  it('ne suit pas la moitié d’un bloc coupé par Entrée', () => {
    const e = open();
    e.commands.setTextSelection(3);
    e.commands.splitBlock();
    expect(ids(e).slice(0, 2)).toEqual(['abc123', null]);
  });

  it('une copie collée avant l’original perd l’identifiant ; l’original le garde', () => {
    const e = open();
    e.commands.insertContentAt(0, cited);
    expect(ids(e)).toEqual([null, 'abc123', null]);
    expect(blockIds(e.getJSON())).toEqual(new Set(['abc123']));
  });

  it('deux exemplaires venus d’ailleurs : le premier garde l’identifiant', () => {
    const e = open();
    const other = { ...cited, attrs: { blockId: 'zzz999' } };
    e.commands.insertContentAt(e.state.doc.content.size, [other, other]);
    expect(ids(e).filter(Boolean)).toEqual(['abc123', 'zzz999']);
  });
});
