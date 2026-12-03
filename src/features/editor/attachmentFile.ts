import { attachmentUrl, type AttachmentRef } from '@/lib/attachments';
import { backend } from '@/lib/backend';

/** Enregistre une pièce jointe sous le nom choisi (boîte de dialogue du système). */
export async function saveAttachmentAs(ref: AttachmentRef) {
  const blob = await (await fetch(await attachmentUrl(ref.id))).blob();
  await backend.saveFile(ref.name, blob);
}
