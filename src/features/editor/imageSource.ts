import { isAttachmentId } from '@/lib/attachmentId';
import type { AttachmentAddress } from '@/lib/useAttachmentUrl';

/*
 * D'où vient une image de document (ADR 0020) : le nœud `image` cite une pièce jointe
 * (`attachment`, son identifiant) ou porte une adresse (`src` : `https:`, ou `data:` pour les
 * images enregistrées avant l'ADR). Un nœud porte l'un ou l'autre ; rien n'est réécrit à la
 * lecture, et ce qui est lisible reste affiché :
 *
 * - les deux à la fois : la pièce jointe d'abord, l'adresse si elle manque ;
 * - un identifiant qui n'en a pas la forme : gardé dans le document, jamais transformé en chemin
 *   (même règle que le cœur, `is_attachment_id`) ; l'adresse sert s'il y en a une.
 */

type Attrs = Record<string, unknown> | null | undefined;

const text = (value: unknown) => (typeof value === 'string' && value ? value : null);

/** Pièce jointe citée par un nœud image, si l'attribut a la forme d'un identifiant. */
export function imageAttachment(attrs: Attrs): string | null {
  const id = text(attrs?.attachment);
  return id && isAttachmentId(id) ? id : null;
}

export type ImageDisplay =
  /** Ni adresse ni pièce jointe : la zone d'import. */
  | { state: 'empty' }
  /** Pièce jointe citée, adresse pas encore connue. */
  | { state: 'pending' }
  | { state: 'shown'; src: string; from: 'attachment' | 'src' }
  /** Pièce jointe citée mais introuvable ou illisible, sans adresse de secours. */
  | { state: 'missing' };

/**
 * Ce que le bloc image montre. `address` : adresse de la pièce jointe (`useAttachmentAddress`) ;
 * `broken` : cette adresse n'a pas pu être lue (fichier absent du disque).
 */
export function imageDisplay(
  attrs: Attrs,
  address: AttachmentAddress,
  broken: boolean,
): ImageDisplay {
  if (imageAttachment(attrs) && !address.failed && !broken) {
    return address.url
      ? { state: 'shown', src: address.url, from: 'attachment' }
      : { state: 'pending' };
  }
  const src = text(attrs?.src);
  if (src) return { state: 'shown', src, from: 'src' };
  return text(attrs?.attachment) ? { state: 'missing' } : { state: 'empty' };
}
