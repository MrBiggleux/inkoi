import { readJournal } from '@/features/journal/model';
import { t } from '@/i18n';
import { saveAttachment } from '@/lib/attachments';
import { backend } from '@/lib/backend';
import { dataUrlBlob, inlineImage, prepareImage } from '@/lib/files';
import { resolveAttachmentUrl } from '@/lib/useAttachmentUrl';
import { useLibrary } from '@/store/library';
import { toast } from '@/store/toasts';

/*
 * Image ajoutée à la main dans un document (ADR 0020 §2) : commande « / », collage,
 * glisser-déposer. Elle est préparée (`prepareImage` : fichier d'origine jusqu'à 5 Mio, réduit
 * au-delà), enregistrée en pièce jointe, et le nœud `image` la cite par `attachment`. L'éditeur
 * n'écrit plus d'image en `data:` dans le contenu d'une page ; celles qui y sont déjà restent
 * lues telles quelles (`imageSource.ts`).
 *
 * Le schéma de la page (2 dès qu'elle cite une image en pièce jointe) est posé par le cœur à
 * l'enregistrement : rien ici ne s'en occupe.
 *
 * Exception, décidée après le lot M1.3 : une **entrée du journal** garde ses images dans son
 * contenu, en `data:` (`keepsImagesInline`). Le verrouillage du journal scelle le contenu d'une
 * entrée, pas le dossier des pièces jointes : une photo enregistrée là y resterait en clair.
 */

/** Attributs du nœud `image` qui cite la pièce jointe enregistrée. */
export interface AttachedImage {
  attachment: string;
  /** Jamais d'adresse avec une pièce jointe : celle d'un bloc réutilisé est retirée. */
  src: null;
  ratio: number | null;
  alt: string;
}

/** Attributs du nœud `image` d'une entrée du journal : l'image reste dans le contenu. */
export interface InlinedImage {
  /** Jamais de pièce jointe : celle d'un bloc collé d'une page ordinaire est retirée. */
  attachment: null;
  src: string;
  ratio: number | null;
  alt: string;
}

/** Le cache de l'interface dit-il que cette page est une entrée du journal ? */
const cachedEntry = (pageId: string) =>
  readJournal(useLibrary.getState().metas.get(pageId)?.appearance) !== null;

/**
 * Ce que le cœur a répondu pour une page : entrée du journal, ou non. Un « non » ne vaut que tant
 * que rien n'a pu le contredire : il est oublié dès que les métadonnées d'une page changent dans
 * l'interface (l'entrée du jour est créée, ouverte, **puis** marquée), et seule la réponse à la
 * dernière demande est retenue, quand deux reviennent dans le désordre.
 */
const answered = new Map<string, boolean>();
/** Rang de la dernière demande faite pour chaque page. */
const asked = new Map<string, number>();
let requests = 0;

useLibrary.subscribe((state, previous) => {
  if (state.metas !== previous.metas) answered.clear();
});

/** Oublie les réponses du cœur (tests). */
export const forgetJournalAnswers = () => {
  answered.clear();
  asked.clear();
};

/**
 * Cette page garde-t-elle ses images dans son contenu ? Oui pour une entrée du journal, que le
 * verrouillage soit activé ou non : l'activer plus tard scelle alors tout ce que l'entrée contient.
 *
 * C'est la garantie du journal, elle ne repose donc pas sur le seul cache de l'interface. Ce cache
 * (`useLibrary.metas`) peut dire « oui » ; il ne peut pas dire « non » : il se charge une fois, peut
 * échouer, ou arriver avant la création de l'entrée du jour. Quand il ne dit pas « oui », la
 * réponse est demandée au cœur, **à chaque fois** : c'est elle, et pas une réponse gardée, qui
 * précède toute écriture de pièce jointe. **Sans réponse du cœur, la page est tenue pour une
 * entrée** : mieux vaut une image dans le contenu d'une page ordinaire qu'une photo du journal en
 * clair.
 */
export async function keepsImagesInline(pageId: string | null | undefined): Promise<boolean> {
  if (!pageId) return false;
  if (cachedEntry(pageId)) return true;
  const turn = ++requests;
  asked.set(pageId, turn);
  let entry = true;
  try {
    entry = readJournal((await backend.getPageMeta(pageId)).appearance) !== null;
  } catch {
    // Cœur muet : dans le doute, une entrée.
  }
  if (cachedEntry(pageId)) return true;
  // Une demande plus récente est en cours : sa réponse fera foi, celle-ci ne dit pas « non ».
  if (asked.get(pageId) !== turn) return entry || (answered.get(pageId) ?? true);
  if (entry) answered.delete(pageId);
  else answered.set(pageId, false);
  return entry;
}

/**
 * La même question, sans attendre : pour ce qui se décide dans une transaction (un contenu collé
 * devient-il des blocs en attente ?). Tant que le cœur n'a pas répondu « non » pour cette page, la
 * réponse est « oui », par prudence, et la question lui est posée. Ce n'est qu'un aiguillage :
 * l'enregistrement d'une pièce jointe redemande toujours au cœur (`keepsImagesInline`).
 */
export function keepsImagesInlineNow(pageId: string | null | undefined): boolean {
  if (!pageId) return false;
  if (cachedEntry(pageId)) return true;
  if (answered.get(pageId) === false) return false;
  if (!asked.has(pageId)) void keepsImagesInline(pageId);
  return true;
}

/**
 * L'image est gardée avec ses métadonnées (position, appareil, auteur) : on ne sait pas les retirer
 * de ce format sans risque. Un import le signale à son rapport ; un ajout à la main le dit ici.
 */
const tellMetadataKept = (name: string) =>
  toast(t('editor.media.metadataKept', { name: name || t('exporting.image') }), 'info');

/** Nom sans extension, comme texte de remplacement par défaut. */
const altOf = (name: string) => name.replace(/\.[^.]+$/, '');

/**
 * Pièces jointes dont on sait qu'elles existent sur cet appareil : enregistrées pendant la séance,
 * ou affichées par un bloc image. Une image copiée ici même se recolle donc sans rien vérifier.
 */
const known = new Set<string>();

export const rememberAttachment = (id: string) => void known.add(id);
export const isKnownAttachment = (id: string) => known.has(id);
/** Oublie les pièces jointes connues (tests). */
export const forgetKnownAttachments = () => known.clear();

/**
 * La pièce jointe `id` existe-t-elle ici, et s'affiche-t-elle ? Son adresse ne le dit pas : dans
 * l'application elle se calcule sans lire le disque. On charge donc l'image, comme le fera le
 * bloc. Une image collée depuis une autre installation d'Inkoi cite un fichier qui n'est pas ici.
 */
export async function attachmentImageLoads(id: string): Promise<boolean> {
  if (known.has(id)) return true;
  const url = await resolveAttachmentUrl(id).catch(() => null);
  if (!url) return false;
  const loads = await new Promise<boolean>((resolve) => {
    const probe = new Image();
    // Sans réponse (image très lourde, lecteur absent) : tenue pour absente. Au pire, la pièce
    // jointe est créée une seconde fois depuis l'image collée.
    const timer = setTimeout(() => resolve(false), 10_000);
    const settle = (ok: boolean) => () => {
      clearTimeout(timer);
      resolve(ok);
    };
    probe.onload = settle(true);
    probe.onerror = settle(false);
    probe.src = url;
  });
  if (loads) known.add(id);
  return loads;
}

/**
 * Enregistre l'image en pièce jointe et rend les attributs du nœud. Échoue si le moteur refuse le
 * fichier (disque plein, dossier illisible) : rien n'est alors écrit dans le document.
 */
export async function attachImage(file: File, alt = altOf(file.name)): Promise<AttachedImage> {
  const prepared = await prepareImage(file);
  const { id } = await saveAttachment(prepared.file);
  known.add(id);
  if (prepared.metadataKept) tellMetadataKept(alt);
  // Adresse demandée tout de suite : le bloc s'affiche sans passer par un cadre vide. Un échec
  // ici n'est pas celui de l'enregistrement ; le bloc dira lui-même que l'image est introuvable.
  await resolveAttachmentUrl(id).catch(() => undefined);
  return { attachment: id, src: null, ratio: prepared.ratio, alt };
}

/**
 * Image `data:` (collée depuis une page web, un autre document) en pièce jointe. Une adresse
 * qui ne se décode pas, ou qui n'est pas une image, échoue avec un message à montrer.
 */
export async function attachDataImage(dataUrl: string, alt: string): Promise<AttachedImage> {
  let blob: Blob | null = null;
  try {
    blob = dataUrlBlob(dataUrl);
  } catch {
    // Message du navigateur (« URI malformed », « Invalid character ») : remplacé plus bas.
  }
  if (!blob?.type.startsWith('image/')) throw new Error(t('editor.media.unreadableImage'));
  return attachImage(new File([blob], 'image', { type: blob.type }), alt);
}

/** Image d'une entrée du journal : redessinée, gardée en `data:`. Rien n'est écrit sur le disque. */
export async function inlineFileImage(file: Blob, alt: string): Promise<InlinedImage> {
  const { src, ratio, metadataKept } = await inlineImage(file);
  if (metadataKept) tellMetadataKept(alt);
  return { attachment: null, src, ratio, alt };
}

/**
 * Image ajoutée à la main, selon la page : une pièce jointe citée (`attachImage`), ou l'image
 * gardée dans le contenu d'une entrée du journal (`inline`).
 */
export const addImage = (
  file: File,
  inline: boolean,
  alt = altOf(file.name),
): Promise<AttachedImage | InlinedImage> =>
  inline ? inlineFileImage(file, alt) : attachImage(file, alt);

/**
 * Image d'un bloc collé dans une entrée du journal, qui citait une pièce jointe : son image
 * (`dataUrl`, jointe par la copie) ou, à défaut, le fichier de la pièce jointe lu ici, redessinée
 * dans le contenu. Échoue si ni l'une ni l'autre ne se lit.
 */
export async function inlineCitedImage(
  attachment: string,
  dataUrl: string | null,
  alt: string,
): Promise<InlinedImage> {
  let blob: Blob | null = null;
  if (dataUrl) {
    try {
      blob = dataUrlBlob(dataUrl);
    } catch {
      // Adresse illisible : reste le fichier de la pièce jointe.
    }
  }
  if (!blob?.type.startsWith('image/')) {
    const response = await fetch(await resolveAttachmentUrl(attachment)).catch(() => null);
    blob = response?.ok ? await response.blob() : null;
  }
  if (!blob?.type.startsWith('image/')) throw new Error(t('editor.media.unreadableImage'));
  return inlineFileImage(blob, alt);
}
