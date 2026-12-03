/**
 * Taille réelle d'un fichier joint, sans le lire ; `null` si le moteur ne la dit pas. La taille
 * notée dans le document vient d'un collage, d'un import ou d'un autre appareil : elle s'affiche,
 * mais ne borne aucune lecture.
 */
export async function attachmentSize(url: string): Promise<number | null> {
  // Démo : le fichier est déjà en mémoire, et son adresse n'accepte que GET.
  if (url.startsWith('blob:')) return (await (await fetch(url)).blob()).size;
  const response = await fetch(url, { method: 'HEAD' });
  const size = response.headers.get('content-length');
  return response.ok && size !== null ? Number(size) : null;
}
