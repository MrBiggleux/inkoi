import { Editor, type JSONContent } from '@tiptap/core';
import { afterEach, describe, expect, it } from 'vitest';
import { documentExtensions } from './extensions';
import {
  applyIndexTerm,
  groupIndexTerms,
  indexTermsOf,
  openIndexTerm,
  removeIndexTerm,
  useIndexTermDialog,
} from './indexTerms';

const editors: Editor[] = [];
afterEach(() => {
  editors.splice(0).forEach((editor) => editor.destroy());
  useIndexTermDialog.setState({ target: null });
});

const term = (entry: string | null = null, sub: string | null = null) => ({
  type: 'indexTerm',
  attrs: { entry, sub },
});

function editorWith(content: JSONContent[]) {
  const editor = new Editor({
    extensions: documentExtensions('page'),
    content: { type: 'doc', content },
  });
  editors.push(editor);
  return editor;
}

const paragraph = (...content: JSONContent[]) => ({ type: 'paragraph', content });

describe('index du livre : termes marqués', () => {
  it('lit une suite de textes marqués ensemble comme une seule occurrence', () => {
    const editor = editorWith([
      paragraph(
        { type: 'text', text: 'Le ' },
        { type: 'text', text: 'phare', marks: [{ type: 'bold' }, term()] },
        { type: 'text', text: ' des brumes', marks: [term()] },
        { type: 'text', text: ' et ' },
        { type: 'text', text: 'Ouessant', marks: [term('Ouessant (île)', 'phares')] },
      ),
      paragraph({ type: 'text', text: 'Phare', marks: [term()] }),
    ]);
    const terms = indexTermsOf(editor.state.doc);
    expect(terms.map((o) => [o.text, o.entry, o.sub])).toEqual([
      ['phare des brumes', 'phare des brumes', null],
      ['Ouessant', 'Ouessant (île)', 'phares'],
      ['Phare', 'Phare', null],
    ]);
  });

  it('regroupe par entrée (casse ignorée) et trie selon la langue', () => {
    const editor = editorWith([
      paragraph(
        { type: 'text', text: 'phare', marks: [term()] },
        { type: 'text', text: ' ' },
        { type: 'text', text: 'écume', marks: [term()] },
        { type: 'text', text: ' ' },
        { type: 'text', text: 'Phare', marks: [term()] },
        { type: 'text', text: ' ' },
        { type: 'text', text: 'gardien', marks: [term('phare', 'gardien')] },
      ),
    ]);
    const groups = groupIndexTerms(indexTermsOf(editor.state.doc), 'fr');
    expect(groups.map((g) => g.entry)).toEqual(['écume', 'phare']);
    expect(groups[1].occurrences).toHaveLength(2);
    expect(groups[1].subs.map((s) => s.sub)).toEqual(['gardien']);
  });

  it('pose, modifie et retire un terme depuis la sélection', () => {
    const editor = editorWith([paragraph({ type: 'text', text: 'Le phare veille.' })]);
    // Rien à indexer sans sélection.
    expect(openIndexTerm(editor)).toBe(false);
    editor.commands.setTextSelection({ from: 4, to: 9 });
    expect(editor.commands.editIndexTerm()).toBe(true);
    const target = useIndexTermDialog.getState().target!;
    expect(target).toMatchObject({ text: 'phare', existing: false, entry: '' });
    // L'entrée égale au texte n'est pas gardée.
    applyIndexTerm(target, ' phare ', '');
    expect(indexTermsOf(editor.state.doc)).toMatchObject([
      { text: 'phare', entry: 'phare', ownEntry: null, sub: null },
    ]);

    // Curseur dans le terme : la fenêtre le reprend en entier.
    editor.commands.setTextSelection(6);
    openIndexTerm(editor);
    const again = useIndexTermDialog.getState().target!;
    expect(again).toMatchObject({ from: 4, to: 9, existing: true });
    applyIndexTerm(again, 'Phare de la Jument', 'gardien');
    expect(indexTermsOf(editor.state.doc)).toMatchObject([
      { entry: 'Phare de la Jument', sub: 'gardien' },
    ]);

    removeIndexTerm(again);
    expect(indexTermsOf(editor.state.doc)).toEqual([]);
    expect(editor.state.doc.textContent).toBe('Le phare veille.');
  });

  it('garde la marque dans le HTML et la relit', () => {
    const editor = editorWith([
      paragraph({ type: 'text', text: 'phare', marks: [term('Phares', 'Bretagne')] }),
    ]);
    const html = editor.getHTML();
    expect(html).toContain('data-index-term');
    const copy = editorWith([]);
    copy.commands.setContent(html);
    expect(indexTermsOf(copy.state.doc)).toMatchObject([{ entry: 'Phares', sub: 'Bretagne' }]);
  });
});
