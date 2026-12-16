/**
 * Pixels d'une image de décoration, redessinée à la taille voulue (#664) : le seul endroit des
 * exports de décorations qui a besoin d'un canevas. Sert au PDF, où une image transparente
 * s'écrit en deux images opaques (`splitAlpha`) ; un SVG importé y est dessiné comme une image,
 * jamais exécuté.
 *
 * `null` sans canevas ou si l'image ne se décode pas : la décoration manquera au PDF, et
 * l'export le dit (`missingDecorations`).
 */
export async function rasterPixels(
  src: string,
  width: number,
  height: number,
): Promise<Uint8ClampedArray | null> {
  if (typeof Image === 'undefined') return null;
  try {
    const img = new Image();
    img.src = src;
    await img.decode();
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(img, 0, 0, width, height);
    return ctx.getImageData(0, 0, width, height).data;
  } catch {
    return null;
  }
}

/** Taille propre d'une image telle que le navigateur l'affiche ; `null` s'il ne la décode pas. */
export async function decodedSize(src: string): Promise<{ width: number; height: number } | null> {
  if (typeof Image === 'undefined') return null;
  try {
    const img = new Image();
    img.src = src;
    await img.decode();
    return img.naturalWidth > 0 && img.naturalHeight > 0
      ? { width: img.naturalWidth, height: img.naturalHeight }
      : null;
  } catch {
    return null;
  }
}
