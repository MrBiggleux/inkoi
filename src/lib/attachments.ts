// Stockage chargé à la demande : les fonctions pures (type, taille) restent utilisables partout, exports compris.
const storage = () => import('./storage').then((m) => m.storage);

export type AttachmentKind = 'pdf' | 'audio' | 'video' | 'file';

/** Pièce jointe telle qu'enregistrée dans un document. */
export interface AttachmentRef {
  id: string;
  name: string;
  mime: string;
  size: number;
}

/** Type d'affichage : lecteur PDF, audio ou vidéo intégré, ou simple carte de fichier. */
export function attachmentKind(mime: string, name: string): AttachmentKind {
  const extension = name.split('.').pop()?.toLowerCase() ?? '';
  if (mime === 'application/pdf' || extension === 'pdf') return 'pdf';
  if (
    mime.startsWith('audio/') ||
    ['mp3', 'wav', 'ogg', 'm4a', 'flac', 'aac', 'opus'].includes(extension)
  )
    return 'audio';
  if (mime.startsWith('video/') || ['mp4', 'webm', 'mov', 'm4v', 'mkv'].includes(extension))
    return 'video';
  return 'file';
}

/** « 2,4 Mo », « 830 Ko »… */
export function formatSize(bytes: number): string {
  const units = ['o', 'Ko', 'Mo', 'Go'];
  let value = bytes;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit++;
  }
  return `${value.toLocaleString('fr-FR', { maximumFractionDigits: unit && value < 10 ? 1 : 0 })} ${units[unit]}`;
}

export async function saveAttachment(file: File): Promise<AttachmentRef> {
  const id = await (await storage()).saveAttachment(file, file.name);
  return { id, name: file.name, mime: file.type, size: file.size };
}

export const attachmentUrl = async (id: string) => (await storage()).attachmentUrl(id);
export const openAttachment = async (ref: AttachmentRef) =>
  (await storage()).openAttachment(ref.id, ref.name);
