// Première ligne vide d'un élément de liste au-dessus d'une carte : repliée (classe
// `item-head-card`) hors du curseur, jamais quand elle a du texte ; libellé de la case tiré de la carte.
import { Editor, type JSONContent } from '@tiptap/core';
import { afterEach, describe, expect, it } from 'vitest';
import { documentExtensions } from './extensions';
import { headsWork, itemLabel } from './itemHead';

const p = (text = ''): JSONContent => ({
  type: 'paragraph',
  content: text ? [{ type: 'text', text }] : [],
});
const card = (title: string | null = 'Library (DEV)'): JSONContent => ({
  type: 'linkPreview',
  attrs: { url: 'https://dev.exemple.org/library', status: 'ready', title },
});
const task = (...content: JSONContent[]): JSONContent => ({
  type: 'taskItem',
  attrs: { checked: false },
  content,
});
const tasks = (...content: JSONContent[]): JSONContent => ({ type: 'taskList', content });

const editors: Editor[] = [];
afterEach(() => editors.splice(0).forEach((editor) => editor.destroy()));

function open(...content: JSONContent[]) {
  const element = document.createElement('div');
  document.body.append(element);
  const editor = new Editor({
    element,
    extensions: documentExtensions('D'),
    content: { type: 'doc', content },
  });
  editors.push(editor);
  return editor;
}
const folded = (editor: Editor) => editor.view.dom.querySelectorAll('p.item-head-card').length;

describe('première ligne d’un élément de liste au-dessus d’une carte', () => {
  it('vide et suivie d’une carte : repliée ; avec du texte, ou sans carte : jamais', () => {
    const editor = open(
      tasks(
        task(p(), card()),
        task(p('Avec du texte'), card()),
        task(p(), tasks(task(p('Sous-tâche')))),
        task(p()),
      ),
      p('Fin'),
    );
    editor.commands.setTextSelection(editor.state.doc.content.size - 1);
    expect(folded(editor)).toBe(1);
    expect(editor.view.dom.querySelector('p.item-head-card')?.closest('li')).toBe(
      editor.view.dom.querySelector('li'),
    );
  });

  it('le curseur l’ouvre ; du texte tapé la garde ouverte ; effacé, elle se replie en sortant', () => {
    const editor = open(tasks(task(p(), card())), p('Fin'));
    editor.commands.setTextSelection(editor.state.doc.content.size - 1);
    expect(folded(editor)).toBe(1);
    // Dans le paragraphe de tête : liste (0), élément (1), paragraphe (2), son contenu (3).
    editor.commands.setTextSelection(3);
    expect(folded(editor)).toBe(0);
    editor.commands.insertContent('Bibliothèque');
    editor.commands.setTextSelection(editor.state.doc.content.size - 1);
    expect(folded(editor)).toBe(0);
    editor.commands.deleteRange({ from: 3, to: 3 + 'Bibliothèque'.length });
    editor.commands.setTextSelection(editor.state.doc.content.size - 1);
    expect(folded(editor)).toBe(1);
  });

  it('suit les modifications faites ailleurs dans la page, et une carte ajoutée ou retirée', () => {
    const editor = open(p('Début'), tasks(task(p(), card()), task(p('B'))), p('Fin'));
    editor.commands.insertContentAt(1, 'Du texte avant. ');
    expect(folded(editor)).toBe(1);
    // La carte retirée : plus rien à replier.
    let at = -1;
    editor.state.doc.descendants((node, pos) => {
      if (node.type.name === 'linkPreview') at = pos;
    });
    editor.commands.deleteRange({ from: at, to: at + 1 });
    editor.commands.setTextSelection(2);
    expect(folded(editor)).toBe(0);
    editor.commands.undo();
    editor.commands.setTextSelection(2);
    expect(folded(editor)).toBe(1);
  });

  it('libellé de la case : le texte de la tâche, sinon le titre ou l’adresse de sa carte', () => {
    const editor = open(
      tasks(task(p('Écrire'), card()), task(p(), card()), task(p(), card(null)), task(p())),
    );
    const labels: string[] = [];
    editor.state.doc.descendants((node) => {
      if (node.type.name === 'taskItem') labels.push(itemLabel(node));
    });
    expect(labels).toEqual(['Écrire', 'Library (DEV)', 'https://dev.exemple.org/library', '']);
    const boxes = [...editor.view.dom.querySelectorAll('input[type=checkbox]')];
    expect(boxes.map((box) => box.getAttribute('aria-label'))).toEqual([
      'Tâche : Écrire',
      'Tâche : Library (DEV)',
      'Tâche : https://dev.exemple.org/library',
      'Tâche vide',
    ]);
  });
});

describe('travail d’une frappe dans une longue liste', () => {
  /** Une seule liste de `count` tâches, une sur cinq en carte sous une première ligne vide. */
  const long = (count: number) =>
    tasks(
      ...Array.from({ length: count }, (_, k) =>
        k % 5 === 0 ? task(p(), card(`Lien ${k}`)) : task(p(`Tâche ${k}`)),
      ),
    );
  const endOf = (editor: Editor, text: string) => {
    let at = -1;
    editor.state.doc.descendants((node, pos) => {
      if (at < 0 && node.isTextblock && node.textContent === text) at = pos + 1 + node.content.size;
    });
    return at;
  };

  it('ne relit que l’élément touché et ses parents, pas toute la liste', () => {
    const editor = open(long(600), p('Fin'));
    // Le curseur hors de la liste : la première ligne où il se trouve reste ouverte.
    editor.commands.setTextSelection(editor.state.doc.content.size - 1);
    expect(folded(editor)).toBe(120);
    headsWork.visited = 0;
    editor.view.dispatch(editor.state.tr.insertText('x', endOf(editor, 'Tâche 599')));
    // La liste, la tâche et son paragraphe : sans rapport avec le nombre de tâches.
    expect(headsWork.visited).toBeLessThanOrEqual(4);
    headsWork.visited = 0;
    editor.view.dispatch(editor.state.tr.insertText('x', endOf(editor, 'Tâche 1')));
    expect(headsWork.visited).toBeLessThanOrEqual(4);
    expect(folded(editor)).toBe(120);
  });

  it('une carte retirée ou ajoutée sous une première ligne vide la rouvre ou la replie, sans relire la liste', () => {
    const editor = open(long(50), p('Fin'));
    editor.commands.setTextSelection(editor.state.doc.content.size - 1);
    expect(folded(editor)).toBe(10);
    // La carte de la première tâche retirée : sa ligne n'est plus repliée, les autres le restent.
    let at = -1;
    editor.state.doc.descendants((node, pos) => {
      if (at < 0 && node.type.name === 'linkPreview') at = pos;
    });
    headsWork.visited = 0;
    editor.view.dispatch(editor.state.tr.delete(at, at + 1));
    expect(folded(editor)).toBe(9);
    expect(headsWork.visited).toBeLessThanOrEqual(4);
    // Remise : la ligne se replie de nouveau.
    editor.view.dispatch(
      editor.state.tr.insert(
        at,
        editor.schema.nodes.linkPreview.create({ url: 'https://exemple.org', status: 'ready' }),
      ),
    );
    expect(folded(editor)).toBe(10);
    // Du texte tapé dans une première ligne repliée : elle s'ouvre pour de bon.
    editor.view.dispatch(editor.state.tr.insertText('Nom', 3));
    editor.commands.setTextSelection(editor.state.doc.content.size - 1);
    expect(folded(editor)).toBe(9);
  });
});
