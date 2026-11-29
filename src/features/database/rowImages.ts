import { saveAttachment } from '@/lib/attachments';
import { imageToDataUrl } from '@/lib/files';

/*
 * Images choisies pour une ligne de base (ADR 0021) : couverture et icône vont en pièces jointes,
 * jamais en `data:` dans la ligne (ADR 0020). Une base de 20 000 lignes est relue en entier à son
 * ouverture : une image rangée dans chaque ligne s'y lirait à chaque fois.
 */

/**
 * Image d'une adresse `data:`, décodée ici plutôt que lue par `fetch` : dans l'application, la
 * politique de sécurité du contenu (`connect-src`) ne liste pas `data:`.
 */
function blobOf(dataUrl: string): Blob {
  const comma = dataUrl.indexOf(',');
  const head = dataUrl.slice('data:'.length, comma);
  const body = dataUrl.slice(comma + 1);
  const type = head.split(';')[0] || 'application/octet-stream';
  if (!/;base64$/i.test(head)) return new Blob([decodeURIComponent(body)], { type });
  return new Blob([Uint8Array.from(atob(body), (c) => c.charCodeAt(0))], { type });
}

/** Image de couverture : réduite comme celle d'une page (1 800 px, JPEG), puis pièce jointe. */
export async function saveRowCoverImage(file: Blob): Promise<string> {
  const image = blobOf(await imageToDataUrl(file));
  const saved = await saveAttachment(new File([image], 'couverture.jpg', { type: 'image/jpeg' }));
  return saved.id;
}

/** Icônes déjà rangées pendant cette session : la même icône sur dix lignes, une seule pièce jointe. */
const savedIcons = new Map<string, Promise<string>>();

/**
 * Icône choisie dans le sélecteur, telle qu'une ligne l'enregistre : un emoji ou une adresse
 * restent tels quels ; une image `data:` (icône personnelle, déjà réduite à 128 px) devient une
 * pièce jointe.
 */
export function storedRowIcon(icon: string): Promise<string> {
  if (!/^data:/i.test(icon)) return Promise.resolve(icon);
  let saved = savedIcons.get(icon);
  if (!saved) {
    saved = (async () => {
      const image = blobOf(icon);
      const name = image.type === 'image/svg+xml' ? 'icone.svg' : 'icone.png';
      return (await saveAttachment(new File([image], name, { type: image.type }))).id;
    })();
    // Un échec n'est pas gardé : le choix suivant réessaie.
    saved.catch(() => savedIcons.delete(icon));
    savedIcons.set(icon, saved);
  }
  return saved;
}
