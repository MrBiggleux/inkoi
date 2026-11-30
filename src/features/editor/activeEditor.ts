import type { Editor } from '@tiptap/core';
import { create } from 'zustand';

/**
 * Éditeur que suivent les panneaux (#82) : Insérer, Format, Sommaire, Infos, l'assistant, la
 * palette. C'est celui du document ouvert, ou celui du contenu d'une ligne de base ouverte
 * (ADR 0021 §4), en pleine page comme en volet.
 */
export const useActiveEditor = create<{ editor: Editor | null }>(() => ({ editor: null }));

/**
 * Éditeurs ouverts, du plus ancien au plus récent. Le dernier est l'éditeur actif : une fiche
 * ouverte par-dessus un document (vue d'une base dans la page) passe devant lui, et le lui rend
 * en se fermant.
 */
const open: { editor: Editor; overlay: boolean }[] = [];

/**
 * Déclare un éditeur ouvert, qui devient l'éditeur actif. Rend la fonction qui le retire : à
 * appeler au démontage (c'est le nettoyage d'un effet). `overlay` : l'éditeur d'une fiche en
 * volet, posée par-dessus la page sans en faire partie.
 */
export function activateEditor(editor: Editor, { overlay = false } = {}): () => void {
  const entry = { editor, overlay };
  open.push(entry);
  useActiveEditor.setState({ editor });
  return () => {
    const index = open.indexOf(entry);
    if (index >= 0) open.splice(index, 1);
    const top = open.at(-1)?.editor ?? null;
    if (useActiveEditor.getState().editor !== top) useActiveEditor.setState({ editor: top });
  };
}

/**
 * Éditeur de la page elle-même, sans la fiche ouverte par-dessus : c'est sa sélection que
 * l'onglet retient en quittant la page (`pageViewMemory`), pas celle d'un volet.
 */
export const pageEditor = (): Editor | null => open.find((e) => !e.overlay)?.editor ?? null;

const keys = new WeakMap<Editor, number>();
let lastKey = 0;

/**
 * Clé React d'un éditeur, pour les composants qui lisent son état (`useEditorState`). L'éditeur
 * actif passe d'un document au contenu d'une fiche ouverte par-dessus, et retour, sans jamais
 * être absent entre les deux ; or `useEditorState` garde l'instantané du précédent tant que le
 * nouveau n'a pas émis de transaction. Avec cette clé, le composant est remonté pour chaque
 * éditeur : `<Outline key={editorKey(editor)} editor={editor} />`.
 */
export function editorKey(editor: Editor): number {
  let key = keys.get(editor);
  if (!key) keys.set(editor, (key = ++lastKey));
  return key;
}
