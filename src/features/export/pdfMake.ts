import type { Content, TFontContainer } from 'pdfmake/interfaces';

/*
 * pdfmake et ses polices, chargés à la demande (≈ 1 Mo), une fois : par la page pour les exports
 * PDF, et par le worker du PDF d'un tableau blanc (`pdfWorker.ts`). Sans autre dépendance, pour
 * que le worker n'emporte que lui.
 */

type PdfMake = typeof import('pdfmake/build/pdfmake');

/**
 * Roboto dans un SVG (tableau blanc, lot W1.5). Le moteur SVG de pdfmake ouvre une police par le
 * nom de fichier que donne la famille, qu'il ne sait pas lire dans son système de fichiers
 * virtuel : la police reste celle d'avant, et le gras ne vient jamais. pdfkit garde chaque police
 * déjà chargée sous son nom PostScript : cette famille donne ces noms-là, et un texte du document
 * en Roboto, dans ses quatre styles (`svgFontLoaders`), les charge avant que le SVG ne se dessine.
 */
export const SVG_ROBOTO = 'InkoiSvgRoboto';
const SVG_ROBOTO_FILES = {
  normal: 'Roboto-Regular',
  bold: 'Roboto-Medium',
  italics: 'Roboto-Italic',
  bolditalics: 'Roboto-MediumItalic',
};

/**
 * Textes vides du document qui chargent Roboto, maigre et gras, droit et italique, pendant la mise en page (qui
 * passe avant le dessin) : à joindre au contenu d'un document dont un SVG porte des textes.
 */
export const svgFontLoaders = (): Content[] =>
  [false, true].flatMap((bold) =>
    [false, true].map((italics) => ({
      text: ' ',
      bold,
      italics,
      fontSize: 1,
      absolutePosition: { x: 0, y: 0 },
    })),
  );

let pdfMakeLoader: Promise<PdfMake> | null = null;

/** pdfmake (≈ 1 Mo avec les polices) n'est chargé qu'au premier export PDF. */
export function loadPdfMake(): Promise<PdfMake> {
  pdfMakeLoader ??= (async () => {
    const [mod, vfs, courier, helvetica] = await Promise.all([
      import('pdfmake/build/pdfmake'),
      import('pdfmake/build/vfs_fonts'),
      import('pdfmake/build/standard-fonts/Courier'),
      import('pdfmake/build/standard-fonts/Helvetica'),
    ]);
    const pdfMake = (mod as unknown as { default?: PdfMake }).default ?? mod;
    pdfMake.addVirtualFileSystem(vfs.default);
    for (const container of [courier, helvetica]) {
      pdfMake.addFontContainer(
        ((container as { default?: unknown }).default ?? container) as TFontContainer,
      );
    }
    pdfMake.addFonts({ [SVG_ROBOTO]: SVG_ROBOTO_FILES });
    return pdfMake;
  })();
  return pdfMakeLoader;
}
