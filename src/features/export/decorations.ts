import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { BuiltinArt } from '@/features/decor/library';
import { readDecorations, type Decoration } from '@/features/decor/model';
import { DECOR_PRINT } from '@/features/theme/contentColors';
import { FONT_STACKS } from '@/features/theme/tokens';
import { currentLocale } from '@/i18n';
import { flatten, parseColor, toHex } from '@/lib/color';
import { escapeHtml as escapeXml } from './escape';

/**
 * Décorations dans les exports et à l'impression (#664) : le dessin, en SVG, de ce que le calque
 * de l'écran (`DecorLayer`) pose au-dessus d'une page. Logique pure.
 *
 * - **Motifs intégrés** : le dessin de l'écran lui-même (`BuiltinArt`, rendu en texte), jamais
 *   recopié. Ses couleurs sont des jetons du thème ; ici elles deviennent les couleurs fixes de
 *   `DECOR_PRINT`. Un essai vérifie qu'aucune valeur d'écran ne reste (`var(…)`, `currentColor`).
 * - **Images importées** : définies une fois (`<image id>`), posées par `<use>` : une image posée
 *   dix fois n'est écrite qu'une fois, dans un SVG comme dans un PDF.
 * - **Place** : centre, largeur et rotation de la décoration, en unités de page, comme à l'écran
 *   (`left`, `top`, `width`, `translate(-50%, -50%) rotate()`).
 *
 * L'ombre portée de l'écran (`drop-shadow` de `decor.css`) n'est pas reprise : elle n'a pas
 * d'équivalent vectoriel dans un PDF.
 */

/** Image d'une décoration, lue pour un export (`decorImages.ts`). */
export interface DecorImage {
  /** L'image, en `data:`. */
  href: string;
  /** Taille propre, en pixels : ses proportions sont celles de l'écran (`height: auto`). */
  width: number;
  height: number;
  /**
   * PDF seulement : opacité de l'image, en niveaux de gris (`data:` PNG). `href` est alors une
   * image opaque, que pdfmake intègre sans la décompresser (`pdfImages.ts`).
   */
  alpha?: string;
}

/** Images des décorations d'une page ou d'un carnet, par pièce jointe. */
export type DecorImages = ReadonlyMap<string, DecorImage>;

/** Couleurs d'impression d'une famille de papiers (`DECOR_PRINT.light` ou `.dark`). */
export type DecorPalette = (typeof DECOR_PRINT)[keyof typeof DECOR_PRINT];

export interface DecorOptions {
  /** Images lues ; une image absente (pièce jointe manquante) est omise, l'export continue. */
  images?: DecorImages;
  /** Couleurs des motifs intégrés ; à défaut, celles des papiers clairs. */
  palette?: DecorPalette;
  /** Dessin remis à pdfmake : texte des tampons dans une police standard du PDF. */
  pdf?: boolean;
  /**
   * Définitions déjà écrites dans le même fichier (images, motifs de washi) : partagé par les
   * pages d'un SVG ou d'un HTML, pour qu'une image n'y soit écrite qu'une fois.
   */
  defined?: Set<string>;
}

/** Nombre écrit court : deux décimales au plus (une unité de page vaut 0,6 point). */
const num = (n: number) => String(Math.round(n * 100) / 100);

/** Identifiant sûr dans un attribut `id` et dans `url(#…)`. */
const safeId = (text: string) => text.replace(/[^A-Za-z0-9_-]/g, '-');

/**
 * Transformation d'un dessin de `width` × `height` posé comme la décoration à l'écran : son
 * centre en (x, y), tourné autour de lui, mis à l'échelle pour mesurer `size` de large.
 */
export function decorTransform(d: Decoration, width: number, height: number): string {
  const scale = Number((d.size / width).toFixed(5));
  const rotate = d.rotate ? ` rotate(${num(d.rotate)})` : '';
  return `translate(${num(d.x)} ${num(d.y)})${rotate} scale(${scale}) translate(${num(-width / 2)} ${num(-height / 2)})`;
}

/**
 * Lettres que les polices standard d'un PDF (WinAnsi) n'ont pas, et leur jumelle qui s'y trouve :
 * en capitales, « Đ » (serbe) et « Ð » se dessinent de la même façon.
 */
const PDF_LETTERS: Record<string, string> = { Đ: 'Ð', đ: 'ð' };

/** Texte tel que la police du PDF sait l'écrire. */
export const pdfStampText = (text: string) =>
  text.replace(/[Đđ]/g, (letter) => PDF_LETTERS[letter]);

/** Ce que les polices standard d'un PDF savent écrire (WinAnsi), ponctuation courante comprise. */
export const PDF_WRITABLE = /^[\x20-\x7e\xa0-\xffŒœŠšŽžŸ–—‘’“”•…€]*$/;

export interface Art {
  width: number;
  height: number;
  /** Définitions (découpe et motif d'une washi tape), sans leur balise `<defs>`. */
  defs: string;
  body: string;
}

/** Dessins déjà convertis : un carnet répète souvent les mêmes motifs. */
const drawn = new Map<string, Art>();

/** Mélange CSS `color-mix(in srgb, a p%, b)` de deux couleurs `#rrggbb`. */
function mix(a: string, percent: number, b: string): string {
  const [over, under] = [parseColor(a), parseColor(b)];
  return over && under ? toHex(flatten({ ...over, a: percent / 100 }, under)) : a;
}

/**
 * Motifs répétés (`<pattern>`) écrits case par case, pour pdfmake : son moteur SVG pose un motif
 * dans le repère du groupe en cours, et un groupe translucide (la bande d'une washi tape) repart
 * d'un repère neuf. Le motif d'une bande tournée ou réduite sortait donc droit, à la taille de la
 * page. Des tracés ordinaires suivent la bande ; sa découpe rogne ce qui dépasse.
 */
export function spreadPatterns(svg: string): string {
  const tiles = new Map<string, { width: number; height: number; body: string }>();
  const attribute = (tag: string, name: string) =>
    Number(new RegExp(`\\b${name}="([\\d.]+)"`).exec(tag)?.[1] ?? 0);
  return svg
    .replace(/<pattern\b([^>]*)>([\s\S]*?)<\/pattern>/g, (_, attributes: string, body: string) => {
      const id = /\bid="([^"]+)"/.exec(attributes)?.[1] ?? '';
      const width = attribute(attributes, 'width');
      tiles.set(id, { width, height: attribute(attributes, 'height'), body });
      return '';
    })
    .replace(
      /<rect\b([^>]*)fill="url\(#([^)]+)\)"[^>]*(?:\/>|><\/rect>)/g,
      (rect, size: string, id: string) => {
        const tile = tiles.get(id);
        if (!tile?.width || !tile.height) return rect;
        let out = '';
        for (let y = 0; y < attribute(size, 'height'); y += tile.height)
          for (let x = 0; x < attribute(size, 'width'); x += tile.width)
            out += `<g transform="translate(${x} ${y})">${tile.body}</g>`;
        return out;
      },
    );
}

/**
 * Dessin d'un motif intégré aux couleurs d'impression : celui de l'écran, dont les valeurs propres
 * à l'écran sont remplacées (teinte, liseré, mélange du papier d'une washi tape, police).
 */
export function builtinArt(
  d: Pick<Decoration, 'type' | 'ref' | 'tone'>,
  palette: DecorPalette,
  pdf: boolean,
): Art {
  const tone = palette[d.tone];
  // Le texte d'un tampon dépend de la langue : elle fait partie de la clé.
  const key = [d.type, d.ref, tone, palette.cut, pdf, currentLocale()].join('|');
  const known = drawn.get(key);
  if (known) return known;

  const markup = renderToStaticMarkup(
    createElement(BuiltinArt, { type: d.type as 'sticker' | 'washi' | 'stamp', motif: d.ref }),
  );
  const box = /viewBox="0 0 ([\d.]+) ([\d.]+)"/.exec(markup);
  let inner = /^<svg\b[^>]*>([\s\S]*)<\/svg>$/.exec(markup)?.[1] ?? '';
  // Astuce React : `useId` donne les mêmes identifiants à chaque rendu en texte ; ils sont
  // remplacés par un nom tiré du motif, de sa teinte et de son liseré. Deux dessins du même nom
  // sont donc identiques : leur rencontre dans une même page ne change rien.
  const base = `decor-${d.type}-${safeId(d.ref)}-${safeId(tone)}-${safeId(palette.cut)}`;
  [...inner.matchAll(/\bid="([^"]+)"/g)].forEach(([, id], i) => {
    inner = inner.replaceAll(`id="${id}"`, `id="${base}-${i}"`);
    inner = inner.replaceAll(`url(#${id})`, `url(#${base}-${i})`);
  });
  inner = inner
    .replace(
      /style="fill:color-mix\(in srgb, currentColor (\d+)%, var\(--bg-elev\)\)"/g,
      (_, percent: string) => `fill="${mix(tone, Number(percent), palette.cut)}"`,
    )
    .replaceAll('currentColor', tone)
    .replaceAll('var(--bg-elev)', palette.cut)
    // Roboto, la police de pdfmake, ne se charge pas dans un SVG : Helvetica, standard du PDF.
    .replaceAll('var(--font-ui)', pdf ? 'Helvetica' : escapeXml(FONT_STACKS.system));
  if (pdf) inner = spreadPatterns(pdfStampText(inner));
  const defs = /<defs>([\s\S]*?)<\/defs>/.exec(inner)?.[1] ?? '';
  const art: Art = {
    width: Number(box?.[1] ?? 100),
    height: Number(box?.[2] ?? 100),
    defs,
    body: inner.replace(/<defs>[\s\S]*?<\/defs>/, ''),
  };
  if (drawn.size > 500) drawn.clear();
  drawn.set(key, art);
  return art;
}

const XLINK = 'xmlns:xlink="http://www.w3.org/1999/xlink"';

/** Nom d'une image dans un fichier : tiré de sa pièce jointe (le même partout où elle est posée). */
export const decorImageId = (ref: string) => `decor-img-${safeId(ref)}`;

/**
 * Définition d'une image. Avec `alpha` (PDF) : l'image opaque sous un masque de luminance, ce que
 * pdfmake écrit en image et masque du PDF sans décompresser de PNG transparent.
 */
export function imageDef(id: string, image: DecorImage): string {
  const box = `width="${image.width}" height="${image.height}"`;
  // Les données ne sont écrites qu'une fois : par `xlink:href`, que lisent tous les lecteurs de
  // SVG, anciens compris (les deux attributs doubleraient le poids du fichier).
  const href = (data: string) => `${XLINK} xlink:href="${escapeXml(data)}"`;
  if (!image.alpha)
    return `<image id="${id}" ${box} preserveAspectRatio="none" ${href(image.href)}/>`;
  return (
    `<mask id="${id}-a" maskUnits="userSpaceOnUse" x="0" y="0" ${box}>` +
    `<image ${box} preserveAspectRatio="none" ${href(image.alpha)}/></mask>` +
    `<g id="${id}"><image ${box} preserveAspectRatio="none" ${href(image.href)} mask="url(#${id}-a)"/></g>`
  );
}

/** Une décoration prête à être posée : ses définitions (à n'écrire qu'une fois) et son dessin. */
interface Piece {
  /** Clé des définitions dans le fichier. */
  key: string;
  defs: string;
  /** Taille propre du dessin. */
  width: number;
  height: number;
  /** Dessin, dans son propre repère (0, 0, largeur, hauteur). */
  body: string;
}

/** Dessin d'une décoration ; `null` pour une image dont la pièce jointe n'a pas pu être lue. */
function piece(d: Decoration, options: DecorOptions): Piece | null {
  if (d.type === 'image') {
    const image = options.images?.get(d.ref);
    if (!image || image.width <= 0 || image.height <= 0) return null;
    const id = decorImageId(d.ref);
    return {
      key: id,
      defs: imageDef(id, image),
      width: image.width,
      height: image.height,
      body: `<use ${XLINK} xlink:href="#${id}" href="#${id}"/>`,
    };
  }
  const art = builtinArt(d, options.palette ?? DECOR_PRINT.light, !!options.pdf);
  return { key: art.defs, defs: art.defs, width: art.width, height: art.height, body: art.body };
}

/** Définitions d'une pièce, la première fois qu'elle paraît dans le fichier ; sinon rien. */
function newDefs(p: Piece, defined: Set<string>): string {
  if (!p.defs || defined.has(p.key)) return '';
  defined.add(p.key);
  return p.defs;
}

/**
 * Calque des décorations d'une page de carnet, en unités de page : un groupe à poser après
 * l'encre (dernier dessiné, donc au-dessus, comme à l'écran). Dans l'ordre de la liste : la
 * dernière décoration est au premier plan. Vide sans décoration à dessiner.
 */
export function decorationsSvg(value: unknown, options: DecorOptions = {}): string {
  const defined = options.defined ?? new Set<string>();
  let defs = '';
  let items = '';
  for (const d of readDecorations(value)) {
    const p = piece(d, options);
    if (!p) continue;
    defs += newDefs(p, defined);
    items += `<g transform="${decorTransform(d, p.width, p.height)}">${p.body}</g>`;
  }
  if (!items) return '';
  return `<g class="decor">${defs ? `<defs>${defs}</defs>` : ''}${items}</g>`;
}

/**
 * Décorations d'un document, pour l'export HTML : un élément par décoration, posé comme à
 * l'écran sur la colonne de texte (large de 1 000 unités, `DECOR_WIDTH`). Les longueurs sont en
 * `cqw` (centième de la largeur du conteneur, `.doc-body`) : la place suit la largeur de la
 * colonne, à l'écran comme sur une feuille. Vide sans décoration à dessiner.
 */
export function decorationsHtml(value: unknown, options: DecorOptions = {}): string {
  const defined = options.defined ?? new Set<string>();
  let defs = '';
  let items = '';
  for (const d of readDecorations(value)) {
    const p = piece(d, options);
    if (!p) continue;
    defs += newDefs(p, defined);
    // Dix unités de page par `cqw`.
    const style =
      `left:${num(d.x / 10)}cqw;top:${num(d.y / 10)}cqw;width:${num(d.size / 10)}cqw;` +
      `transform:translate(-50%,-50%) rotate(${num(d.rotate)}deg)`;
    items += `<svg xmlns="http://www.w3.org/2000/svg" class="decor" viewBox="0 0 ${p.width} ${p.height}" style="${style}">${p.body}</svg>`;
  }
  if (!items) return '';
  // Les définitions vivent dans un dessin sans taille : les `<use>` et les motifs y renvoient.
  const shared = defs
    ? `<svg xmlns="http://www.w3.org/2000/svg" class="decor-defs" width="0" height="0"><defs>${defs}</defs></svg>`
    : '';
  return `<div class="decor-layer" aria-hidden="true">${shared}${items}</div>`;
}

/** Styles du calque des décorations d'un document exporté en HTML. */
export const DECOR_STYLES = `
.doc-body { position: relative; container-type: inline-size; }
.decor-layer { position: absolute; inset: 0; pointer-events: none; }
.decor-defs { position: absolute; }
svg.decor { position: absolute; height: auto; overflow: visible; }
`;

/** Décorations d'une liste dont l'image n'a pas pu être lue : elles manqueront à l'export. */
export const missingDecorations = (decorations: readonly Decoration[], images: DecorImages) =>
  decorations.filter((d) => d.type === 'image' && !images.has(d.ref)).length;
