import { readImages } from '@/features/ink/pageObjects';
import { attachmentUrl } from '@/lib/attachments';
import { readNotebook } from '@/lib/notebook';

/** Données d'une image (`data:`), lisible par pdfmake : PNG ou JPEG, sinon redessinée en PNG. */
async function dataUri(blob: Blob): Promise<string> {
  if (blob.type === 'image/png' || blob.type === 'image/jpeg')
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result as string);
      reader.onerror = () => reject(reader.error ?? new Error('image'));
      reader.readAsDataURL(blob);
    });
  // SVG, WebP, GIF : redessinés sur un canevas (le SVG assaini n'est jamais exécuté).
  const url = URL.createObjectURL(blob);
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, img.naturalWidth || 800);
    canvas.height = Math.max(1, img.naturalHeight || 800);
    canvas.getContext('2d')!.drawImage(img, 0, 0, canvas.width, canvas.height);
    return canvas.toDataURL('image/png');
  } finally {
    URL.revokeObjectURL(url);
  }
}

/**
 * Images des pages d'un carnet (#107), lues pour l'export : pièce jointe → données intégrées au
 * SVG ou au PDF. Une image illisible est simplement omise.
 */
export async function notebookImageData(content: unknown): Promise<Map<string, string>> {
  const refs = new Set(
    readNotebook(content).pages.flatMap((page) => readImages(page.images).map((i) => i.ref)),
  );
  const data = new Map<string, string>();
  await Promise.all(
    [...refs].map(async (ref) => {
      try {
        const blob = await (await fetch(await attachmentUrl(ref))).blob();
        data.set(ref, await dataUri(blob));
      } catch {
        // Pièce jointe absente ou illisible : la page s'exporte sans elle.
      }
    }),
  );
  return data;
}
