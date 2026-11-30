import type { Editor } from '@tiptap/core';
import { describe, expect, it } from 'vitest';
import { activateEditor, editorKey, pageEditor, useActiveEditor } from './activeEditor';

// Le registre ne lit rien de l'éditeur : un objet suffit à en tenir lieu.
const editor = (name: string) => ({ name }) as unknown as Editor;
const active = () => useActiveEditor.getState().editor;

describe('éditeur actif (panneau de droite, ADR 0021 §4)', () => {
  it('suit le document ouvert, puis plus rien', () => {
    const doc = editor('document');
    const close = activateEditor(doc);
    expect(active()).toBe(doc);
    expect(pageEditor()).toBe(doc);
    close();
    expect(active()).toBeNull();
    expect(pageEditor()).toBeNull();
  });

  it('une fiche en volet passe devant le document, et le lui rend en se fermant', () => {
    const doc = editor('document');
    const row = editor('fiche');
    const closeDoc = activateEditor(doc);
    const closeRow = activateEditor(row, { overlay: true });
    expect(active()).toBe(row);
    // La place de la page se note avec son éditeur à elle, pas celui du volet.
    expect(pageEditor()).toBe(doc);
    closeRow();
    expect(active()).toBe(doc);
    closeDoc();
    expect(active()).toBeNull();
  });

  it('une fiche en volet sur une base : seule, elle n’est pas l’éditeur de la page', () => {
    const row = editor('fiche');
    const close = activateEditor(row, { overlay: true });
    expect(active()).toBe(row);
    expect(pageEditor()).toBeNull();
    close();
  });

  it('du volet à la pleine page : les deux éditeurs se croisent sans se gêner', () => {
    const drawer = editor('volet');
    const page = editor('pleine page');
    const closeDrawer = activateEditor(drawer, { overlay: true });
    // La page de la ligne se monte pendant que le volet finit de sortir.
    const closePage = activateEditor(page);
    expect(active()).toBe(page);
    closeDrawer();
    expect(active()).toBe(page);
    expect(pageEditor()).toBe(page);
    closePage();
    expect(active()).toBeNull();
  });

  it('retirer deux fois le même éditeur ne retire rien d’autre', () => {
    const doc = editor('document');
    const row = editor('fiche');
    const closeDoc = activateEditor(doc);
    const closeRow = activateEditor(row, { overlay: true });
    closeRow();
    closeRow();
    expect(active()).toBe(doc);
    closeDoc();
  });

  it('donne à chaque éditeur une clé stable, distincte de celle d’un autre', () => {
    const a = editor('a');
    const b = editor('b');
    expect(editorKey(a)).toBe(editorKey(a));
    expect(editorKey(a)).not.toBe(editorKey(b));
  });
});
