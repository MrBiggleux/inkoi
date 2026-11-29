/**
 * Identifiants des pièces jointes (`uuid.ext`), mêmes règles que le cœur
 * (`inkoi_core::is_attachment_id`, `import::new_attachment_id`). Module sans dépendance : les
 * moteurs, l'archive et l'éditeur l'importent.
 */

/** Même règle que le cœur (`is_attachment_id`) : aucun chemin ne sort du dossier. */
export const isAttachmentId = (id: string) =>
  id.length > 0 &&
  id.length <= 64 &&
  !id.startsWith('.') &&
  !id.includes('..') &&
  /^[A-Za-z0-9.-]+$/.test(id);

/** Types des images, par extension d'identifiant (celle du vrai fichier). */
const IMAGE_TYPES: Record<string, string | undefined> = {
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  gif: 'image/gif',
  webp: 'image/webp',
  avif: 'image/avif',
  bmp: 'image/bmp',
  svg: 'image/svg+xml',
};

/**
 * Type d'image d'une pièce jointe, lu sur l'extension de son identifiant comme le fait le
 * protocole `asset:` ; `null` si ce n'est pas une image.
 */
export const imageTypeOfId = (id: string): string | null =>
  (id.includes('.') && IMAGE_TYPES[id.slice(id.lastIndexOf('.') + 1).toLowerCase()]) || null;

/**
 * Identifiant d'une nouvelle pièce jointe : `uuid.ext`, l'extension du nom d'origine réduite à
 * ses lettres et chiffres ASCII (8 au plus, en minuscules), ou `uuid` seul sans extension.
 */
export function newAttachmentId(originalName: string): string {
  const dot = originalName.lastIndexOf('.');
  const extension =
    dot < 0
      ? ''
      : [...originalName.slice(dot + 1)]
          .filter((c) => /^[A-Za-z0-9]$/.test(c))
          .slice(0, 8)
          .join('')
          .toLowerCase();
  const id = crypto.randomUUID();
  return extension ? `${id}.${extension}` : id;
}

/**
 * Chemins des pièces jointes sans une requête par fichier : le dossier est lu une fois, au
 * premier chemin demandé (`ask`, la commande du moteur), et les suivants s'en déduisent. Un
 * document de cinquante images ne fait donc qu'un appel, et les ouvertures suivantes aucun.
 *
 * L'identifiant est vérifié ici comme le moteur le vérifie (`refuse` construit son erreur), car
 * il n'y passe plus.
 */
export function attachmentPathResolver(
  ask: (id: string) => Promise<string>,
  refuse: (id: string) => Error,
): (id: string) => Promise<string> {
  let folder: Promise<string> | null = null;
  return async (id) => {
    if (!isAttachmentId(id)) throw refuse(id);
    const current = (folder ??= ask(id).then((path) => {
      // Le moteur rend `<dossier><séparateur><identifiant>` : tout ce qui précède est le dossier.
      if (!path.endsWith(id)) throw refuse(id);
      return path.slice(0, path.length - id.length);
    }));
    try {
      return (await current) + id;
    } catch (error) {
      // Échec du premier appel : le suivant redemande le dossier.
      if (folder === current) folder = null;
      throw error;
    }
  };
}
