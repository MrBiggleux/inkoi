import type { Editor } from '@tiptap/core';
import { closeHistory } from '@tiptap/pm/history';
import type { Node as ProseMirrorNode } from '@tiptap/pm/model';
import { yUndoPluginKey } from '@tiptap/y-tiptap';
import { rewriteRowContent } from '@/features/database/rowRewrite';
import { editorsOf, freezeEnd, freezePage, isFrozen } from '@/features/editor/editorFreeze';
import { backend } from '@/lib/backend';
import { BackendError, isEngineError } from '@/lib/backend/errors';
import { flushPendingSaves } from '@/lib/hooks';
import { isReadOnlyPage } from '@/lib/pageKinds';
import type { Transcript } from '@/lib/transcribe';
import { settleWrites, useWorkspace } from '@/store/workspace';

/** Où se trouve une note vocale : sa page, ou la ligne de base dont elle est dans le contenu. */
export interface VoicePlace {
  pageId: string;
  rowId?: string;
  attachmentId: string;
}

interface Json {
  type?: string;
  attrs?: Record<string, unknown>;
  content?: Json[];
}

const block = (attachmentId: string, transcript: Transcript) => ({
  type: 'transcript',
  attrs: { attachmentId, language: transcript.language, segments: transcript.segments },
});

const some = (node: Json, test: (node: Json) => boolean): boolean =>
  test(node) || (node.content ?? []).some((child) => some(child, test));

const isTranscript = (attachmentId: string) => (node: Json) =>
  node.type === 'transcript' && node.attrs?.attachmentId === attachmentId;
const isSoundOf = (attachmentId: string) => (node: Json) =>
  node.type === 'attachment' && node.attrs?.id === attachmentId;

/**
 * Le contenu avec sa transcription sous le son. Rendu tel quel (le même objet) si le son n'y est
 * plus, ou s'il y est déjà transcrit. Un encart de fichiers n'accepte que des fichiers : la
 * transcription d'un son qui y a été rangé va sous l'encart.
 */
export function withTranscript(content: unknown, attachmentId: string, transcript: Transcript) {
  const root = content as Json | null;
  if (!root || some(root, isTranscript(attachmentId))) return content;
  const isSound = isSoundOf(attachmentId);
  const add = (node: Json): Json => {
    const children = node.content ?? [];
    const at = children.findIndex((c) => isSound(c) || (c.type === 'fileBox' && some(c, isSound)));
    if (at >= 0)
      return {
        ...node,
        content: [
          ...children.slice(0, at + 1),
          block(attachmentId, transcript),
          ...children.slice(at + 1),
        ],
      };
    const inside = children.findIndex((child) => some(child, isSound));
    return inside < 0
      ? node
      : { ...node, content: children.map((child, i) => (i === inside ? add(child) : child)) };
  };
  return add(root);
}

/** Fin du bloc du son dans un document ouvert (de son encart, s'il est rangé dans un). */
function endOfSound(doc: ProseMirrorNode, attachmentId: string): number | null {
  let end: number | null = null;
  doc.descendants((node, pos, parent) => {
    if (end !== null) return false;
    if (node.type.name !== 'attachment' || node.attrs.id !== attachmentId) return true;
    end = parent?.type.name === 'fileBox' ? doc.resolve(pos).after() : pos + node.nodeSize;
    return false;
  });
  return end;
}

function hasTranscript(doc: ProseMirrorNode, attachmentId: string): boolean {
  let found = false;
  doc.descendants((node) => {
    if (node.type.name === 'transcript' && node.attrs.attachmentId === attachmentId) found = true;
    return !found;
  });
  return found;
}

/**
 * Dans l'éditeur ouvert : un seul pas d'historique, à part de ce qui se tape au même moment (un
 * Annuler retire la transcription, pas la phrase en cours). Ni la sélection ni le focus ne bougent.
 */
function insertInEditor(editor: Editor, end: number, attachmentId: string, transcript: Transcript) {
  if (hasTranscript(editor.state.doc, attachmentId)) return;
  // Document tenu en Yjs : son historique réunit les modifications proches dans le temps.
  const undo = (
    yUndoPluginKey.getState(editor.state) as
      { undoManager?: { stopCapturing: () => void } } | undefined
  )?.undoManager;
  undo?.stopCapturing();
  const { schema, tr } = editor.state;
  editor.view.dispatch(
    closeHistory(tr.insert(end, schema.nodeFromJSON(block(attachmentId, transcript)))),
  );
  undo?.stopCapturing();
  // Bloc refusé à cet endroit par le schéma, ou écriture suspendue : rien n'a été posé.
  if (!hasTranscript(editor.state.doc, attachmentId)) throw new BackendError('transcribeFailed');
}

/** L'éditeur ouvert qui montre ce son, s'il y en a un. */
const editorWith = ({ pageId, rowId, attachmentId }: VoicePlace) =>
  editorsOf(pageId, rowId).find((e) => endOfSound(e.state.doc, attachmentId) !== null);

/** Le même, une fois finie une réécriture de sa page (« Alléger les pages »). */
async function openEditor(place: VoicePlace): Promise<Editor | undefined> {
  while (isFrozen(place.pageId)) await freezeEnd(place.pageId);
  return editorWith(place);
}

/**
 * Appelle `wake` une fois, quand l'éditeur en lecture seule qui montre ce son redevient modifiable
 * (l'IA a fini d'écrire dans la page) ou disparaît (page rechargée ou fermée). Rend l'arrêt.
 */
export function whenWritable(place: VoicePlace, wake: () => void): () => void {
  const editor = editorWith(place);
  if (!editor) return () => {};
  const changes = ['update', 'transaction', 'editable'] as const;
  let over = false;
  const leave = () => {
    if (over) return;
    stop();
    wake();
  };
  const check = () => {
    if (editor.isEditable) leave();
  };
  const stop = () => {
    over = true;
    for (const event of changes) editor.off(event, check);
    editor.off('destroy', leave);
  };
  for (const event of changes) editor.on(event, check);
  editor.on('destroy', leave);
  // Redevenu modifiable entre la lecture de son état et maintenant.
  queueMicrotask(check);
  return stop;
}

/** Contenu enregistré de la page, ou de la ligne. */
async function storedContent({ pageId, rowId }: VoicePlace) {
  const page = await backend.getPage(pageId);
  const content = rowId ? await backend.getRowContent(pageId, rowId) : page.content;
  return { content: content as Json | null, readOnly: isReadOnlyPage(page) };
}

/**
 * Où en est une note vocale, avant de lire son son : `ready` (à transcrire), `done` (déjà
 * transcrite), `gone` (son, ligne ou page qui n'existent plus), `blocked` (la page ne peut pas être
 * écrite pour l'instant : journal verrouillé, lecture seule).
 */
export async function voiceNoteState(
  place: VoicePlace,
): Promise<'ready' | 'done' | 'gone' | 'blocked'> {
  const { attachmentId } = place;
  const editor = await openEditor(place);
  if (editor) {
    if (hasTranscript(editor.state.doc, attachmentId)) return 'done';
    return editor.isEditable ? 'ready' : 'blocked';
  }
  try {
    const { content, readOnly } = await storedContent(place);
    if (!content || !some(content, isSoundOf(attachmentId))) return 'gone';
    if (some(content, isTranscript(attachmentId))) return 'done';
    return readOnly ? 'blocked' : 'ready';
  } catch (error) {
    if (isEngineError(error) && error.code === 'journalLocked') return 'blocked';
    if (isEngineError(error) && error.code === 'pageNotFound') return 'gone';
    throw error;
  }
}

/**
 * Pose la transcription sous le son, que sa page soit ouverte ou non. Ne fait rien si le son n'y
 * est plus, ou s'il a été transcrit entre-temps. Rejette si la page ne peut pas être écrite.
 *
 * Page fermée : le chemin d'« Alléger les pages » (`lighten.ts`). La page est gelée le temps de la
 * relire et de l'écrire, donc un éditeur qui s'ouvre à ce moment-là attend le nouveau contenu, et
 * un enregistrement encore en route se fusionne au lieu d'écraser la transcription.
 */
export async function insertTranscript(place: VoicePlace, transcript: Transcript): Promise<void> {
  const { pageId, rowId, attachmentId } = place;
  const editor = await openEditor(place);
  if (editor) {
    if (!editor.isEditable) throw new BackendError('readOnlyContent', pageId);
    const end = endOfSound(editor.state.doc, attachmentId);
    if (end !== null) insertInEditor(editor, end, attachmentId, transcript);
    return;
  }
  if (rowId) {
    // Rien à poser : la fiche n'est pas réécrite pour rien.
    const { content } = await storedContent(place);
    if (withTranscript(content, attachmentId, transcript) === content) return;
    await rewriteRowContent(pageId, rowId, (content) =>
      withTranscript(content, attachmentId, transcript),
    );
    return;
  }
  flushPendingSaves();
  const frozen = freezePage(pageId);
  try {
    await settleWrites();
    await frozen.settled();
    const { content } = await backend.getPage(pageId);
    const next = withTranscript(content, attachmentId, transcript);
    if (next === content) {
      frozen.thaw();
      return;
    }
    await backend.updatePage(pageId, { content: next });
  } catch (error) {
    frozen.thaw();
    throw error;
  }
  await frozen.rewritten();
  await settleWrites();
  // Relit la liste des pages, et la page elle-même si elle s'ouvrait à ce moment-là.
  await useWorkspace
    .getState()
    .refresh([pageId])
    .catch(() => undefined);
}
