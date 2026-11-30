// Images d'une sélection confiée à l'IA (relecture du lot M1.3) : elles ne partent pas, et
// survivent au remplacement par la réponse.
import { Editor, type JSONContent } from '@tiptap/core';
import { afterEach, describe, expect, it } from 'vitest';
import { documentExtensions } from '@/features/editor/extensions';
import { insertMarkdown, selectionMarkdown } from './aiText';

const ID = '11111111-1111-4111-8111-111111111111.png';
const PNG = `data:image/png;base64,${'iVBORw0KGgo'.repeat(400)}=`;
const paragraph = (text: string): JSONContent => ({
  type: 'paragraph',
  content: [{ type: 'text', text }],
});
const image = (attrs: Record<string, unknown>): JSONContent => ({ type: 'image', attrs });

let editors: Editor[] = [];
function editorOf(...content: JSONContent[]) {
  const editor = new Editor({
    extensions: documentExtensions('page'),
    content: { type: 'doc', content },
  });
  editors.push(editor);
  return editor;
}
afterEach(() => {
  editors.forEach((editor) => editor.destroy());
  editors = [];
});

const images = (editor: Editor) =>
  (editor.getJSON().content ?? [])
    .filter((node) => node.type === 'image')
    .map((node) =>
      Object.fromEntries(Object.entries(node.attrs ?? {}).filter(([, value]) => value != null)),
    );

describe('texte confié à l’IA', () => {
  it('ne porte ni la pièce jointe ni la `data:` d’une image, seulement un repère', () => {
    const editor = editorOf(
      paragraph('Avant'),
      image({ attachment: ID, alt: 'Photo', caption: 'Le port', width: 60 }),
      image({ src: PNG, alt: 'Ancienne' }),
      image({ src: 'https://exemple.org/a.png', alt: 'En ligne' }),
    );
    const markdown = selectionMarkdown(editor, 0, editor.state.doc.content.size);
    expect(markdown).toMatch(/!\[Photo\]\(inkoi-image:[0-9a-f]{8}\)/);
    expect(markdown).toMatch(/!\[Ancienne\]\(inkoi-image:[0-9a-f]{8}\)/);
    expect(markdown).toContain('![En ligne](https://exemple.org/a.png)');
    expect(markdown).not.toContain(ID);
    expect(markdown).not.toContain('data:image');
    expect(markdown.length).toBeLessThan(200);
  });

  it('« Remplacer » rend l’image avec sa pièce jointe, sa légende et sa largeur', () => {
    const editor = editorOf(
      paragraph('Un texte a corriger.'),
      image({ attachment: ID, alt: 'Photo', caption: 'Le port', width: 60, ratio: 0.5 }),
      image({ src: PNG, alt: 'Ancienne' }),
    );
    const end = editor.state.doc.content.size;
    const markdown = selectionMarkdown(editor, 0, end);
    // Réponse de l'IA : le texte corrigé, un texte de remplacement traduit, les repères gardés.
    const answer = markdown
      .replace('a corriger', 'à corriger')
      .replace('![Photo]', '![Photo du port]');
    insertMarkdown(editor, 0, end, answer);
    expect(editor.state.doc.firstChild?.textContent).toBe('Un texte à corriger.');
    expect(images(editor)).toEqual([
      { attachment: ID, alt: 'Photo du port', caption: 'Le port', width: 60, ratio: 0.5 },
      { src: PNG, alt: 'Ancienne' },
    ]);
  });

  it('un repère inconnu laisse un bloc image vide, jamais une adresse fausse', () => {
    const editor = editorOf(paragraph('Avant'));
    insertMarkdown(editor, 0, 0, '![Inventée](inkoi-image:00000000)');
    expect(images(editor)).toEqual([{ alt: 'Inventée' }]);
  });

  it('un repère abîmé par le modèle n’est jamais gardé comme adresse', () => {
    const editor = editorOf(paragraph('Avant'));
    // Sept chiffres, majuscules, texte ajouté : le préfixe suffit à le reconnaître.
    insertMarkdown(
      editor,
      0,
      0,
      '![Un](inkoi-image:1A2B3C4)\n\n![Deux](INKOI-IMAGE:zzzz)\n\n![Trois](inkoi-image:1a2b3c4d5e)',
    );
    expect(images(editor)).toEqual([{ alt: 'Un' }, { alt: 'Deux' }, { alt: 'Trois' }]);
    expect(JSON.stringify(editor.getJSON())).not.toMatch(/inkoi-image/i);
  });

  it('un repère déguisé en adresse est reconnu : l’image revient, ou le bloc reste vide', () => {
    const editor = editorOf(paragraph('Texte.'), image({ attachment: ID, alt: 'Photo' }));
    const end = editor.state.doc.content.size;
    const token = /inkoi-image:[0-9a-f]{8}/.exec(selectionMarkdown(editor, 0, end))![0];
    const disguised = [
      `![A](https://${token})`,
      `![B](./${token.toUpperCase()})`,
      `![C](${token.replace(':', '%3A')})`,
      '![D](https://inkoi-image:zz)',
    ].join('\n\n');
    insertMarkdown(editor, 0, end, disguised);
    expect(images(editor)).toEqual([
      { attachment: ID, alt: 'A' },
      { attachment: ID, alt: 'B' },
      { attachment: ID, alt: 'C' },
      { alt: 'D' },
    ]);
    expect(JSON.stringify(editor.getJSON())).not.toMatch(/inkoi-image/i);
  });
});
