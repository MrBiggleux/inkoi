import { saveAttachment } from '@/lib/attachments';
import { dataUrlBlob, prepareImage } from '@/lib/files';
import { resolveAttachmentUrl } from '@/lib/useAttachmentUrl';

/*
 * Image ajoutée à la main dans un document (ADR 0020 §2) : commande « / », collage,
 * glisser-déposer. Elle est préparée (`prepareImage` : fichier d'origine jusqu'à 5 Mio, réduit
 * au-delà), enregistrée en pièce jointe, et le nœud `image` la cite par `attachment`. L'éditeur
 * n'écrit plus d'image en `data:` dans le contenu d'une page ; celles qui y sont déjà restent
 * lues telles quelles (`imageSource.ts`).
 *
 * Le schéma de la page (2 dès qu'elle cite une image en pièce jointe) est posé par le cœur à
 * l'enregistrement : rien ici ne s'en occupe.
 */

/** Attributs du nœud `image` qui cite la pièce jointe enregistrée. */
export interface AttachedImage {
  attachment: string;
  /** Jamais d'adresse avec une pièce jointe : celle d'un bloc réutilisé est retirée. */
  src: null;
  ratio: number | null;
  alt: string;
}

/** Nom sans extension, comme texte de remplacement par défaut. */
const altOf = (name: string) => name.replace(/\.[^.]+$/, '');

/**
 * Enregistre l'image en pièce jointe et rend les attributs du nœud. Échoue si le moteur refuse le
 * fichier (disque plein, dossier illisible) : rien n'est alors écrit dans le document.
 */
export async function attachImage(file: File, alt = altOf(file.name)): Promise<AttachedImage> {
  const prepared = await prepareImage(file);
  const { id } = await saveAttachment(prepared.file);
  // Adresse demandée tout de suite : le bloc s'affiche sans passer par un cadre vide. Un échec
  // ici n'est pas celui de l'enregistrement ; le bloc dira lui-même que l'image est introuvable.
  await resolveAttachmentUrl(id).catch(() => undefined);
  return { attachment: id, src: null, ratio: prepared.ratio, alt };
}

/** Image `data:` (collée depuis une page web, un autre document) en pièce jointe. */
export function attachDataImage(dataUrl: string, alt: string): Promise<AttachedImage> {
  const blob = dataUrlBlob(dataUrl);
  return attachImage(new File([blob], 'image', { type: blob.type }), alt);
}
