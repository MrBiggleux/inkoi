import robotoItalic from 'pdfmake/build/fonts/Roboto/Roboto-Italic.ttf?url';
import robotoMediumItalic from 'pdfmake/build/fonts/Roboto/Roboto-MediumItalic.ttf?url';
import robotoMedium from 'pdfmake/build/fonts/Roboto/Roboto-Medium.ttf?url';
import robotoRegular from 'pdfmake/build/fonts/Roboto/Roboto-Regular.ttf?url';
import type { FontSpec, TextMeasure } from '@/features/whiteboard/scene';

/*
 * Le PDF d'un tableau blanc mis en page dans la police qu'il écrit (lot W1.5, relecture).
 *
 * pdfmake écrit tous les textes d'un SVG en Roboto, sa police embarquée (`pdfMake.ts`). Coupés pour
 * la police de l'écran, ils dépassaient de leur place (un texte en Caveat gras : 30 % plus large
 * en Roboto) et un texte centré finissait avant son milieu. Embarquer les polices de l'application
 * n'est pas possible sans dépendance nouvelle : ce sont des `woff2` variables découpées par
 * alphabet (latin, latin étendu, cyrillique…), alors que pdfkit n'embarque qu'un fichier par style
 * et ne sait pas tirer le gras d'un axe variable. Le PDF est donc **mis en page en Roboto** : les
 * fichiers de pdfmake, chargés dans la page par `FontFace` (quatre, 160 Ko environ chacun, au premier PDF), servent
 * à mesurer ; ses lignes tombent ainsi où pdfmake les écrit, rien ne dépasse, le centré est centré.
 */

/** Famille des mesures du PDF, propre à Inkoi : elle ne remplace aucune police de la page. */
export const PDF_FAMILY = '"Inkoi PDF Roboto"';

let loading: Promise<boolean> | null = null;

/** Charge Roboto (400) et Roboto Medium, le gras de pdfmake (500), droits et italiques ; faux sans `FontFace`. */
export function loadPdfFonts(): Promise<boolean> {
  loading ??= (async () => {
    if (typeof FontFace === 'undefined' || typeof document === 'undefined' || !document.fonts)
      return false;
    try {
      const faces = [
        new FontFace('Inkoi PDF Roboto', `url(${robotoRegular})`, { weight: '400' }),
        new FontFace('Inkoi PDF Roboto', `url(${robotoMedium})`, { weight: '500' }),
        new FontFace('Inkoi PDF Roboto', `url(${robotoItalic})`, {
          weight: '400',
          style: 'italic',
        }),
        new FontFace('Inkoi PDF Roboto', `url(${robotoMediumItalic})`, {
          weight: '500',
          style: 'italic',
        }),
      ];
      for (const face of faces) document.fonts.add(await face.load());
      return true;
    } catch {
      return false;
    }
  })();
  return loading;
}

/** Une police de la scène telle que pdfmake l'écrit : Roboto, gras en Medium. */
export const pdfFont = (font: FontSpec): FontSpec => ({
  family: PDF_FAMILY,
  size: font.size,
  weight: font.weight >= 600 ? (500 as FontSpec['weight']) : 400,
  italic: font.italic,
});

/**
 * Mesures du PDF : en Roboto, chaque texte tel que le PDF l'écrit (`write` : émojis retirés).
 * `base` mesure dans n'importe quelle police (le canevas de la page).
 */
export function pdfMeasure(base: TextMeasure, write: (text: string) => string): TextMeasure {
  return {
    width: (text, font) => base.width(write(text), pdfFont(font)),
    ascent: (font) => base.ascent(pdfFont(font)),
    descent: (font) => base.descent(pdfFont(font)),
  };
}
