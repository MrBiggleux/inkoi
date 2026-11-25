import { Editor, type JSONContent } from '@tiptap/core';
import { TextSelection } from '@tiptap/pm/state';
import { afterEach, describe, expect, it } from 'vitest';
import { appendBlocks, titleFrom } from '@/lib/docAppend';
import type { PageSummary } from '@/lib/types';
import { documentExtensions } from './extensions';
import { placeAfter, removeMoved, selectionBlocks, useMoveText, openMoveText } from './moveText';

const editors: Editor[] = [];
afterEach(() => {
  editors.splice(0).forEach((editor) => editor.destroy());
  useMoveText.getState().close();
});

const p = (text: string): JSONContent => ({ type: 'paragraph', content: [{ type: 'text', text }] });

function editorWith(content: JSONContent[]) {
  const editor = new Editor({
    extensions: documentExtensions('page', true),
    content: { type: 'doc', content },
  });
  editors.push(editor);
  return editor;
}

/** Sélectionne de `start` (début du texte `a`) à la fin du texte `b`. */
function select(editor: Editor, a: string, b: string) {
  let from = 0;
  let to = 0;
  editor.state.doc.descendants((node, pos) => {
    if (node.isText && node.text === a && !from) from = pos;
    if (node.isText && node.text === b) to = pos + node.nodeSize;
  });
  editor.view.dispatch(
    editor.state.tr.setSelection(TextSelection.create(editor.state.doc, from, to)),
  );
}

const page = (id: string, parentId: string | null, position: number, spaceId = 's1') =>
  ({ id, parentId, position, spaceId, title: id, kind: 'document' }) as PageSummary;

describe('Déplacer vers…', () => {
  it('prend les blocs sélectionnés, listes comprises', () => {
    const editor = editorWith([
      p('Avant'),
      p('Premier'),
      { type: 'bulletList', content: [{ type: 'listItem', content: [p('Puce')] }] },
      p('Après'),
    ]);
    select(editor, 'Premier', 'Puce');
    const blocks = selectionBlocks(editor.state);
    expect(blocks.map((b) => b.type)).toEqual(['paragraph', 'bulletList']);
    expect(titleFrom(blocks)).toBe('Premier Puce');
  });

  it('retire le texte une fois écrit ailleurs, jamais s’il a changé entre-temps', () => {
    const editor = editorWith([p('Garder'), p('Partir'), p('Garder aussi')]);
    select(editor, 'Partir', 'Partir');
    openMoveText(editor.view, 'page');
    const request = useMoveText.getState().request!;
    expect(request.blocks).toHaveLength(1);
    expect(request.blocks[0]).toMatchObject(p('Partir'));
    // Destination : un document existant, le texte à la fin.
    const after = appendBlocks({ type: 'doc', content: [p('Là-bas')] }, request.blocks);
    expect((after.content as JSONContent[]).map((b) => b.content?.[0].text)).toEqual([
      'Là-bas',
      'Partir',
    ]);
    expect(removeMoved(request)).toBe(true);
    expect(editor.getText()).not.toContain('Partir');

    // Le texte a été modifié avant la fin : il est copié, pas retiré.
    select(editor, 'Garder aussi', 'Garder aussi');
    openMoveText(editor.view, 'page');
    const second = useMoveText.getState().request!;
    editor.commands.insertContentAt(second.from + 1, 'X');
    expect(removeMoved(second)).toBe(false);
    expect(editor.getText()).toContain('aussi');
  });

  it('ne s’ouvre pas sans sélection ni sur une page en lecture seule', () => {
    const editor = editorWith([p('Texte')]);
    openMoveText(editor.view, 'page');
    expect(useMoveText.getState().request).toBeNull();
    select(editor, 'Texte', 'Texte');
    editor.setEditable(false);
    openMoveText(editor.view, 'page');
    expect(useMoveText.getState().request).toBeNull();
  });

  it('place la nouvelle page juste après la page ouverte, dans son espace', () => {
    const pages = [
      page('a', null, 1),
      page('b', null, 2),
      page('autre-espace', null, 2.5, 's2'),
      page('c', null, 3),
      page('enfant', 'b', 1),
    ];
    expect(placeAfter(pages, 'b')).toEqual({ parentId: null, beforeId: 'c', spaceId: 's1' });
    expect(placeAfter(pages, 'c')).toEqual({ parentId: null, beforeId: null, spaceId: 's1' });
    expect(placeAfter(pages, 'enfant')).toEqual({ parentId: 'b', beforeId: null, spaceId: 's1' });
  });

  it('propose un titre court tiré du texte', () => {
    const long =
      'Un texte assez long pour dépasser la limite fixée au titre proposé par défaut ici';
    expect(titleFrom([p(long)], 40)).toBe('Un texte assez long pour dépasser la');
    expect(titleFrom([p(long)], 40, true)).toBe('Un texte assez long pour dépasser la…');
    expect(titleFrom([p('Court')])).toBe('Court');
  });
});
