/*
 * Copie d'une image dans le presse-papiers du système, pour la coller dans une autre application
 * (menu d'une image de document).
 *
 * Par l'API web (`navigator.clipboard.write`), déjà utilisée pour « Copier le lien » d'une page :
 * aucun greffon Tauri de plus. Deux contraintes viennent des webviews :
 * - **PNG seulement** : c'est le seul format d'image que tous acceptent d'écrire (WebView2 comme
 *   WKWebView). Une image d'un autre type est donc redessinée en PNG ; un GIF animé n'emporte que
 *   sa première image.
 * - **Dans le geste** : WebKit (WKWebView de macOS) refuse une écriture demandée après une
 *   attente. L'écriture part donc tout de suite, et l'image lui est donnée en promesse
 *   (`ClipboardItem` l'accepte), le temps de la lire et de la redessiner.
 */

/** Le webview ne sait pas écrire d'image dans le presse-papiers. */
export class ClipboardUnavailable extends Error {
  constructor() {
    super('clipboardUnavailable');
  }
}

/** Le presse-papiers accepte-t-il une image ici ? */
export const canCopyImage = () =>
  typeof navigator !== 'undefined' &&
  typeof navigator.clipboard?.write === 'function' &&
  typeof ClipboardItem === 'function';

/** Image du fichier, par `createImageBitmap`, sinon par un élément `<img>` (SVG dans WebKit). */
async function drawable(blob: Blob): Promise<{
  source: CanvasImageSource;
  width: number;
  height: number;
  close: () => void;
}> {
  try {
    const bitmap = await createImageBitmap(blob);
    return {
      source: bitmap,
      width: bitmap.width,
      height: bitmap.height,
      close: () => bitmap.close(),
    };
  } catch {
    const url = URL.createObjectURL(blob);
    const image = new Image();
    try {
      await new Promise<void>((resolve, reject) => {
        image.onload = () => resolve();
        image.onerror = () => reject(new Error('image'));
        image.src = url;
      });
    } catch (error) {
      URL.revokeObjectURL(url);
      throw error;
    }
    return {
      source: image,
      // Un SVG sans taille propre : une taille lisible plutôt qu'une image vide.
      width: image.naturalWidth || 1024,
      height: image.naturalHeight || 1024,
      close: () => URL.revokeObjectURL(url),
    };
  }
}

/** L'image en PNG : telle quelle si elle l'est déjà, redessinée sinon, à sa taille d'origine. */
export async function toPng(blob: Blob): Promise<Blob> {
  if (blob.type === 'image/png') return blob;
  const { source, width, height, close } = await drawable(blob);
  try {
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, width);
    canvas.height = Math.max(1, height);
    canvas.getContext('2d')!.drawImage(source, 0, 0, canvas.width, canvas.height);
    const png = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/png'));
    if (!png) throw new Error('image');
    return png;
  } finally {
    close();
  }
}

/**
 * Pose l'image dans le presse-papiers. `image` : sa lecture en cours ; l'écriture, elle, est
 * demandée sans attendre (voir plus haut). Rejette `ClipboardUnavailable` si le webview ne sait
 * pas le faire, et l'erreur du webview s'il refuse (autorisation, image illisible).
 */
export async function copyImage(image: Promise<Blob>): Promise<void> {
  if (!canCopyImage()) {
    // La lecture est peut-être en échec elle aussi : son rejet ne doit pas rester sans suite.
    image.catch(() => undefined);
    throw new ClipboardUnavailable();
  }
  const png = image.then(toPng);
  // Un refus synchrone du webview laisserait cette promesse sans suite.
  png.catch(() => undefined);
  await navigator.clipboard.write([new ClipboardItem({ 'image/png': png })]);
}
