/**
 * Notes vocales en pages (#321) : reprise d'un enregistrement interrompu, import de dictaphone.
 */
import { currentLocale, t } from '@/i18n';
import { attachmentKind } from '@/lib/attachments';
import { backend } from '@/lib/backend';
import type { FinishedRecording, Recording } from '@/lib/recordings';
import type { Page } from '@/lib/types';
import { autoTranscribe } from './autoTranscribe';

/** Bloc fichier d'un son joint. */
export const attachmentBlock = (file: FinishedRecording) => ({
  type: 'attachment',
  attrs: { id: file.id, name: file.name, mime: file.mime, size: file.size },
});

const formatDate = (date: Date) =>
  date.toLocaleString(currentLocale(), { dateStyle: 'long', timeStyle: 'short' });

/**
 * Page de document qui porte un son, avec une phrase d'introduction facultative. Le son est
 * transcrit de lui-même si ce réglage est activé.
 */
export async function voiceNotePage(input: {
  parentId: string | null;
  title: string;
  file: FinishedRecording;
  intro?: string;
}): Promise<Page> {
  const page = await backend.createPage({
    kind: 'document',
    parentId: input.parentId,
    title: input.title,
    icon: '🎙️',
  });
  const content = [
    ...(input.intro ? [{ type: 'paragraph', content: [{ type: 'text', text: input.intro }] }] : []),
    attachmentBlock(input.file),
  ];
  const written = await backend.updatePage(page.id, { content: { type: 'doc', content } });
  autoTranscribe([{ pageId: page.id, attachmentId: input.file.id }]);
  return written;
}

/**
 * Reprend un enregistrement interrompu : le son devient une pièce jointe, dans une page rangée
 * sous la page où il avait commencé (si elle existe encore), sinon à la racine.
 */
export async function recoverRecording(recording: Recording): Promise<Page> {
  const date = formatDate(new Date(recording.startedAt));
  const file = await backend.recordingFinish(recording.id, t('voice.defaultName', { date }));
  const pages = await backend.listPages();
  const parent = pages.find((p) => p.id === recording.pageId) ?? null;
  return voiceNotePage({
    parentId: parent?.id ?? null,
    title: t('voice.recovery.pageTitle', { date }),
    file,
  });
}

/** Fichier son d'un dictaphone (d'après son type, sinon son extension). */
export const isAudioFile = (file: File) => attachmentKind(file.type, file.name) === 'audio';

/** Titre d'une note importée : le nom du fichier sans extension. */
export const fileStem = (name: string) => name.replace(/\.[^.]+$/, '').trim() || name;

/**
 * Importe des enregistrements de dictaphone : une note par fichier dans `parentId`, datée
 * d'après le fichier (date de modification, celle que garde le dictaphone en général).
 * Renvoie le nombre de notes créées.
 */
export async function importAudioFiles(
  files: File[],
  parentId: string | null,
  onProgress?: (done: number, count: number) => void,
): Promise<number> {
  const audio = files.filter(isAudioFile);
  let done = 0;
  for (const file of audio) {
    onProgress?.(done, audio.length);
    const id = await backend.saveAttachment(file, file.name);
    await voiceNotePage({
      parentId,
      title: fileStem(file.name),
      file: { id, name: file.name, mime: file.type, size: file.size },
      intro: t('voice.import.recordedOn', { date: formatDate(new Date(file.lastModified)) }),
    });
    done++;
  }
  onProgress?.(done, audio.length);
  return done;
}
