// Petite fenêtre des notes de bas de page : rien ne se perd en l'ouvrant puis en la refermant
// (relecture de la PR 529 : une note avec un exposant était supprimée).
import { Editor, type JSONContent } from '@tiptap/core';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, describe, expect, it } from 'vitest';
import { documentExtensions } from './extensions';
import type { InlineJSON } from './footnoteModel';
import { noteExtensions, noteReadable } from './footnoteSchema';
import { openFootnote, useFootnoteEdit } from './footnotes';
import { FootnoteEditorHost } from './FootnoteViews';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const noRects = () => [] as unknown as DOMRectList;
Range.prototype.getClientRects ??= noRects;
Range.prototype.getBoundingClientRect ??= () => new DOMRect();
Element.prototype.getClientRects ??= noRects;

const editors: Editor[] = [];
let root: Root | null = null;
afterEach(async () => {
  if (root) await act(async () => root!.unmount());
  root = null;
  useFootnoteEdit.setState({ target: null });
  editors.splice(0).forEach((e) => e.destroy());
  document.body.innerHTML = '';
});

const text = (value: string, marks: string[] = []): InlineJSON =>
  marks.length
    ? { type: 'text', text: value, marks: marks.map((type) => ({ type })) }
    : { type: 'text', text: value };
const power = (marks: string[]) => [text('Soit 10'), text('3', marks)];

/** Texte de la note, lu par le schéma de la petite fenêtre. */
const inNote = (content: InlineJSON[]) => {
  const e = new Editor({
    extensions: noteExtensions(null),
    content: { type: 'doc', content: [{ type: 'paragraph', content: content as JSONContent[] }] },
  });
  editors.push(e);
  return e.getJSON().content?.[0].content;
};

describe('schéma de la petite fenêtre', () => {
  it.each([['superscript'], ['subscript'], ['highlight'], ['textStyle'], ['bold']])(
    'une note avec « %s » s’ouvre avec son texte',
    (mark) => {
      expect(noteReadable(power([mark]))).toBe(true);
      expect(inNote(power([mark]))).toHaveLength(2);
    },
  );

  it('une marque inconnue : illisible ici', () => {
    expect(noteReadable(power(['marqueVenueDuFutur']))).toBe(false);
    expect(noteReadable([{ type: 'blocInconnu' }])).toBe(false);
    expect(noteReadable(power([]))).toBe(true);
  });
});

describe('raccourcis dans la petite fenêtre', () => {
  it('⌘/Ctrl + Maj + Espace : espace insécable', () => {
    const e = new Editor({
      extensions: noteExtensions(null),
      content: { type: 'doc', content: [{ type: 'paragraph', content: [text('voir p.12')] }] },
    });
    editors.push(e);
    e.commands.setTextSelection(8);
    e.view.someProp('handleKeyDown', (handle) =>
      handle(e.view, new KeyboardEvent('keydown', { key: ' ', ctrlKey: true, shiftKey: true })),
    );
    expect(e.getText()).toBe('voir p.\u00a012');
  });
});

describe('ouvrir puis refermer une note', () => {
  /** Document avec une note, sa petite fenêtre ouverte ; rend la note après Échap. */
  async function roundTrip(content: InlineJSON[]) {
    const page = document.createElement('div');
    document.body.append(page);
    const editor = new Editor({
      element: page,
      extensions: documentExtensions('page'),
      content: {
        type: 'doc',
        content: [
          {
            type: 'paragraph',
            content: [
              { type: 'text', text: 'Appel' },
              { type: 'footnote', attrs: { content } },
            ],
          },
        ],
      },
    });
    editors.push(editor);
    const host = document.createElement('div');
    document.body.append(host);
    root = createRoot(host);
    await act(async () => root!.render(<FootnoteEditorHost editor={editor} />));
    await act(async () => openFootnote(editor, 6));
    await act(async () => new Promise((resolve) => setTimeout(resolve, 30)));
    // Échap dans la petite fenêtre (ou ailleurs) : enregistre et referme.
    const input = document.querySelector<HTMLElement>('.footnote-input');
    expect(input).not.toBeNull();
    await act(async () => {
      input!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    });
    expect(useFootnoteEdit.getState().target).toBeNull();
    const note = editor.state.doc.nodeAt(6);
    return note?.type.name === 'footnote' ? (note.attrs.content as InlineJSON[]) : null;
  }

  it('une note avec un exposant garde son texte et son exposant', async () => {
    expect(await roundTrip(power(['superscript']))).toEqual(power(['superscript']));
  });

  it('une note que la fenêtre ne sait pas lire n’est ni vidée ni supprimée', async () => {
    const unknown = power(['marqueVenueDuFutur']);
    expect(await roundTrip(unknown)).toEqual(unknown);
  });
});
