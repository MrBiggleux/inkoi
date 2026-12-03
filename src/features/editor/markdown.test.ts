import { Editor } from '@tiptap/core';
import { TaskItem, TaskList } from '@tiptap/extension-list';
import StarterKit from '@tiptap/starter-kit';
import { afterEach, describe, expect, it } from 'vitest';
import {
  interpretMarkdown,
  joinMarkdownLines,
  looksLikeMarkdown,
  markdownExtensions,
} from './markdown';

// Éditeurs détruits après chaque test (minuteurs de ProseMirror, voir italic.test.ts).
const editors: Editor[] = [];
afterEach(() => editors.splice(0).forEach((editor) => editor.destroy()));

const editorWith = (content: unknown) => {
  const editor = new Editor({
    extensions: [StarterKit, TaskList, TaskItem, ...markdownExtensions],
    content: content as object,
  });
  editors.push(editor);
  return editor;
};

describe('Markdown', () => {
  it('reconnaît le Markdown, pas le texte ordinaire', () => {
    expect(looksLikeMarkdown('# Titre 1')).toBe(true);
    expect(looksLikeMarkdown('Intro\n- un\n- deux')).toBe(true);
    expect(looksLikeMarkdown('Du **gras** ici')).toBe(true);
    expect(looksLikeMarkdown('| a | b |\n|---|---|')).toBe(true);
    expect(looksLikeMarkdown('Rendez-vous à 9 h, salle B.')).toBe(false);
    expect(looksLikeMarkdown('#hashtag sans espace')).toBe(false);
    expect(looksLikeMarkdown('https://exemple.fr/page')).toBe(false);
  });

  it('regroupe listes et blocs de code, sépare les paragraphes', () => {
    expect(joinMarkdownLines(['# Titre', 'Texte', '- a', '- b'])).toBe(
      '# Titre\n\nTexte\n\n- a\n- b',
    );
    expect(joinMarkdownLines(['```js', 'let a = 1;', '', '```'])).toBe('```js\nlet a = 1;\n\n```');
  });

  it('interprète des lignes déjà saisies : # Titre 1 devient un titre', () => {
    const editor = editorWith({
      type: 'doc',
      content: [
        { type: 'paragraph', content: [{ type: 'text', text: '# Titre 1' }] },
        {
          type: 'paragraph',
          content: [{ type: 'text', text: 'Du **gras** et un [lien](https://exemple.fr)' }],
        },
        { type: 'paragraph', content: [{ type: 'text', text: '- [ ] à faire' }] },
      ],
    });
    editor.commands.selectAll();
    expect(interpretMarkdown(editor)).toBe(true);
    const html = editor.getHTML();
    expect(html).toContain('<h1>Titre 1</h1>');
    expect(html).toContain('<strong>gras</strong>');
    expect(html).toContain('href="https://exemple.fr"');
    expect(html).toContain('data-type="taskList"');
  });

  it('dans une citation : la ligne du curseur est interprétée, la citation et ses voisins restent', () => {
    const editor = editorWith({
      type: 'doc',
      content: [
        {
          type: 'blockquote',
          content: [
            { type: 'paragraph', content: [{ type: 'text', text: 'Avant' }] },
            { type: 'paragraph', content: [{ type: 'text', text: '## Titre' }] },
          ],
        },
        { type: 'paragraph', content: [{ type: 'text', text: 'Fin' }] },
      ],
    });
    let at = -1;
    editor.state.doc.descendants((node, pos) => {
      if (node.isTextblock && node.textContent === '## Titre') at = pos + 2;
    });
    editor.commands.setTextSelection(at);
    expect(interpretMarkdown(editor)).toBe(true);
    const quote = editor.state.doc.child(0);
    expect(quote.type.name).toBe('blockquote');
    expect([
      quote.child(0).textContent,
      quote.child(1).type.name,
      quote.child(1).textContent,
    ]).toEqual(['Avant', 'heading', 'Titre']);
    expect(editor.state.doc.lastChild?.textContent).toBe('Fin');
  });

  it('insère du Markdown collé avec sa mise en forme', () => {
    const editor = editorWith('');
    editor.commands.insertContent('## Étapes\n\n1. Ouvrir\n2. Coller\n\n> Astuce', {
      contentType: 'markdown',
    });
    const html = editor.getHTML();
    expect(html).toContain('<h2>Étapes</h2>');
    expect(html).toContain('<ol>');
    expect(html).toContain('<blockquote>');
  });
});
