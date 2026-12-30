import { imageDef, type DecorImages } from '@/features/export/decorations';
import { strokeOutline } from '@/features/ink/strokes';
import type { InkStroke } from '@/lib/types';
import { pace, type Pace } from './pace';
import { spanRules, type FontSpec, type Scene, type SceneOp, type TextLine } from './scene';

/*
 * Une scène de tableau blanc (`scene.ts`) en SVG autonome (lot W1.5) : export SVG, page d'un PDF
 * (par pdfmake) et feuille imprimée. Aucun script, aucune ressource extérieure (les images sont
 * incorporées en données), aucun `foreignObject` : des textes, des tracés et des images, que
 * tout logiciel de dessin ouvre. Rien d'interne n'y passe : ni identifiant d'objet ni de pièce
 * jointe, ni lien ; les seuls identifiants sont ceux des découpes et du motif, numérotés ici.
 *
 * Le travail est découpé en tranches (`pace.ts`) : le tableau de référence compte 20 000 tracés.
 */

/** Données des images d'une scène, par pièce jointe (adresses `data:`). */
export type SceneImages = ReadonlyMap<string, string>;

export interface SvgOptions {
  /** Titre du fichier (`<title>`). */
  title?: string;
  images?: SceneImages;
  /** Images posées comme des décorations, par pièce jointe : jamais aplaties sur un fond. */
  decorImages?: DecorImages;
  /**
   * Pour pdfmake : graisse en mot (`bold`, seule lue par son moteur SVG), et chaque texte passé
   * par `text` (émojis retirés : la police du PDF n'en a pas).
   */
  pdf?: { text: (value: string) => string };
  /** Dimensions écrites sur la racine ; celles de la scène par défaut (une unité, un pixel). */
  size?: { width: string; height: string };
  signal?: AbortSignal;
  /** Minuteur des tranches, partagé entre les pages d'un même PDF (une page dure 2 ms). */
  timer?: Pace;
  /**
   * Préfixe des identifiants de découpe et de motif : plusieurs SVG dans un même document HTML
   * (la feuille imprimée) ne doivent pas se prendre leurs découpes.
   */
  ids?: string;
}

const escapeXml = (text: string) =>
  text
    .replace(/[<>&"']/g, (c) => `&#${c.charCodeAt(0)};`)
    .replace(
      // Caractères interdits en XML 1.0 (contrôles), retirés : le fichier doit s'ouvrir.
      // eslint-disable-next-line no-control-regex
      /[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]/g,
      '',
    );
const n = (v: number) => String(Math.round(v * 100) / 100);

/** Écart toléré entre le contour de l'écran et celui de l'export : 0,2 pixel à 200 %. */
export const INK_TOLERANCE = 0.1;

/** Distance d'un point au segment [a, b]. */
function segmentDistance(p: number[], a: number[], b: number[]): number {
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const length = dx * dx + dy * dy;
  const t = length
    ? Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / length))
    : 0;
  return Math.hypot(p[0] - a[0] - t * dx, p[1] - a[1] - t * dy);
}

/**
 * Contour simplifié (Ramer-Douglas-Peucker) : les points à moins de `tolerance` de la ligne qui
 * joint leurs voisins gardés sont retirés. `perfect-freehand` en donne près de 200 pour un trait
 * de 24 points ; un sur quatre suffit à le redessiner à 0,1 unité près.
 */
export function simplifyOutline(outline: number[][], tolerance = INK_TOLERANCE): number[][] {
  if (outline.length < 4) return outline;
  const keep = new Uint8Array(outline.length);
  keep[0] = keep[outline.length - 1] = 1;
  const stack: [number, number][] = [[0, outline.length - 1]];
  while (stack.length) {
    const [first, last] = stack.pop()!;
    let worst = -1;
    let far = 0;
    for (let i = first + 1; i < last; i++) {
      const d = segmentDistance(outline[i], outline[first], outline[last]);
      if (d > far) {
        far = d;
        worst = i;
      }
    }
    if (worst >= 0 && far > tolerance) {
      keep[worst] = 1;
      stack.push([first, worst], [worst, last]);
    }
  }
  return outline.filter((_, i) => keep[i]);
}

/** Un nombre à une décimale, sans zéro inutile (« 3 », « -0.4 »). */
const d1 = (v: number) => {
  const r = Math.round(v * 10) / 10;
  return Object.is(r, -0) ? '0' : String(r);
};

/**
 * Tracé d'un trait d'encre, compact : la même courbe que l'écran (`outlineToSvgPath` des carnets :
 * chaque point du contour en point de contrôle d'une quadratique qui finit au milieu du suivant),
 * sur le contour simplifié, en coordonnées relatives à une décimale. Six à huit fois plus court :
 * 20 000 tracés font un SVG de quelques dizaines de mégaoctets au lieu de 140.
 */
export function compactInkPath(outline: number[][]): string {
  const points = simplifyOutline(outline);
  if (points.length < 2) return '';
  const round = (v: number) => Math.round(v * 10) / 10;
  let cx = round(points[0][0]);
  let cy = round(points[0][1]);
  const parts = [`M${d1(cx)} ${d1(cy)}q`];
  for (let i = 0; i < points.length; i++) {
    const [x0, y0] = points[i];
    const [x1, y1] = points[(i + 1) % points.length];
    const qx = round(x0);
    const qy = round(y0);
    const ex = round((x0 + x1) / 2);
    const ey = round((y0 + y1) / 2);
    parts.push(`${d1(qx - cx)} ${d1(qy - cy)} ${d1(ex - cx)} ${d1(ey - cy)}`);
    cx = ex;
    cy = ey;
  }
  return `${parts[0]}${parts.slice(1).join(' ')}Z`;
}

/** Tracé d'un trait d'encre : le contour de `perfect-freehand`, celui des tuiles de l'écran. */
export const inkPath = (stroke: InkStroke) => compactInkPath(strokeOutline(stroke));

/** Pas du motif du fond, en unités, à une échelle donnée : doublé tant qu'il ferait moins de 16 px. */
export function patternStep(pixelsPerUnit: number): number {
  let step = 32;
  while (step * pixelsPerUnit < 16) step *= 2;
  return step;
}

/**
 * Motif du fond, comme à l'écran (`whiteboard.css`, `.wb-pattern`) : un point de 1 px au milieu de
 * chaque case, ou un trait de 1 px en haut (et à gauche pour le quadrillage). Les cases partent de
 * l'origine du plan. `unit` : la taille d'un pixel de l'écran, en unités du plan.
 */
export function patternTile(kind: 'dots' | 'grid' | 'lines', step: number, unit: number): string {
  if (kind === 'dots') {
    const r = 1.25 * unit;
    const c = step / 2;
    return `M${n(c - r)},${n(c)} a${n(r)},${n(r)} 0 1 0 ${n(2 * r)},0 a${n(r)},${n(r)} 0 1 0 ${n(-2 * r)},0 Z`;
  }
  const top = `M0,0 H${n(step)} V${n(unit)} H0 Z`;
  return kind === 'grid' ? `${top} M0,0 H${n(unit)} V${n(step)} H0 Z` : top;
}

function fontAttrs(font: FontSpec, pdf: boolean): string {
  return `font-family="${escapeXml(font.family)}" font-size="${n(font.size)}"${styleAttrs(font, pdf)}`;
}

/** Graisse et italique d'une police ; rien pour un texte ordinaire. */
function styleAttrs(font: FontSpec, pdf: boolean): string {
  const weight =
    font.weight === 400 ? '' : ` font-weight="${pdf || font.weight === 700 ? 'bold' : '600'}"`;
  return `${weight}${font.italic ? ' font-style="italic"' : ''}`;
}

/** Début d'une ligne, quel que soit son alignement (soulignement). */
const lineStart = (line: TextLine, anchor: 'start' | 'middle') =>
  anchor === 'middle' ? line.x - line.width / 2 : line.x;

export class SvgWriter {
  private out: string[] = [];
  private clips = 0;
  /** Définitions déjà écrites : dessins des décorations, et nom de chaque image posée. */
  private readonly arts = new Set<string>();
  private readonly pictures = new Map<string, string>();
  private readonly pdf: SvgOptions['pdf'];

  constructor(private readonly options: SvgOptions) {
    this.pdf = options.pdf;
  }

  private text(op: Extract<SceneOp, { type: 'text' }>) {
    const pdf = this.pdf;
    const lines = op.lines
      .map((line) => ({
        ...line,
        text: pdf ? pdf.text(line.text) : line.text,
        spans: line.spans?.map((span) => ({
          ...span,
          text: pdf ? pdf.text(span.text) : span.text,
        })),
      }))
      .filter((line) => line.text.trim());
    if (!lines.length) return;
    // Pour pdfmake, chaque ligne part de son début, calculé ici : son moteur SVG centre mal un
    // texte (`text-anchor: middle`), de 9 à 14 points trop à gauche, ligne par ligne. Le PDF écrit
    // en Roboto, un peu plus étroite que la police de l'écran : une ligne centrée y finit un rien
    // avant le milieu de sa place, et son soulignement un rien après elle.
    const centred = op.anchor === 'middle' && !pdf;
    const anchor = centred ? ' text-anchor="middle"' : '';
    const spans = lines
      .map((line) => {
        const x = op.anchor === 'middle' && pdf ? line.x - line.width / 2 : line.x;
        const place = `x="${n(x)}" y="${n(line.y)}"`;
        if (!line.spans) return `<tspan ${place}>${escapeXml(line.text)}</tspan>`;
        // Texte riche : les morceaux se suivent d'eux-mêmes, dans la police que le lecteur a. Le
        // PDF les place un par un, à la largeur mesurée dans sa police : son moteur SVG retire les
        // espaces de tête d'un morceau, qui se collerait au précédent.
        let at = x;
        return line.spans
          .map((span, i) => {
            const start = at + (pdf ? (span.lead ?? 0) : 0);
            const where = !i || pdf ? `x="${n(start)}" y="${n(line.y)}"` : '';
            at += span.width;
            // Le gras de l'objet entier est sur `<text>` : un morceau sans gras le dit.
            const plain = span.font.weight === 400 && op.font.weight !== 400;
            const style = `${plain ? ' font-weight="normal"' : ''}${styleAttrs(span.font, !!pdf)}`;
            return `<tspan${where && ` ${where}`}${style}>${escapeXml(pdf ? span.text.trimStart() : span.text)}</tspan>`;
          })
          .join('');
      })
      .join('');
    const attrs = `${fontAttrs(op.font, !!pdf)}${anchor} xml:space="preserve"`;
    // Détourage (étiquette d'un connecteur) : un aplat de la couleur du fond sous chaque ligne,
    // que tout logiciel lit. Ni `paint-order` (SVG 2 : un logiciel qui l'ignore peint le trait
    // blanc par-dessus les lettres), ni le même texte écrit deux fois (il serait copié deux fois).
    if (op.halo)
      for (const line of lines)
        this.out.push(
          `<rect x="${n(lineStart(line, op.anchor) - 2)}" y="${n(line.y - op.font.size * 0.85)}" width="${n(line.width + 4)}" height="${n(op.font.size * 1.15)}" rx="2" fill="${op.halo}"/>`,
        );
    this.out.push(`<text ${attrs} fill="${op.fill}">${spans}</text>`);
    for (const line of lines) {
      let at = lineStart(line, op.anchor);
      for (const span of line.spans ?? []) {
        for (const rule of spanRules(span, at, line.y))
          this.out.push(
            `<rect x="${n(rule.x)}" y="${n(rule.y)}" width="${n(span.width)}" height="${n(rule.height)}" fill="${op.fill}"/>`,
          );
        at += span.width;
      }
    }
    if (op.underline)
      for (const line of lines)
        this.out.push(
          `<rect x="${n(lineStart(line, op.anchor))}" y="${n(line.y + op.font.size * 0.1)}" width="${n(line.width)}" height="${n(Math.max(1, op.font.size / 16))}" fill="${op.fill}"/>`,
        );
  }

  private path(op: Extract<SceneOp, { type: 'path' }>) {
    if (!op.d) return;
    const attrs = [`d="${op.d}"`, `fill="${op.fill ?? 'none'}"`];
    if (op.fillOpacity !== undefined && op.fillOpacity < 1)
      attrs.push(`fill-opacity="${op.fillOpacity}"`);
    if (op.stroke) {
      attrs.push(`stroke="${op.stroke}"`, `stroke-width="${n(op.width ?? 1)}"`);
      if (op.dash) attrs.push(`stroke-dasharray="${op.dash.map(n).join(' ')}"`);
      if (op.round) attrs.push('stroke-linecap="round" stroke-linejoin="round"');
    }
    this.out.push(`<path ${attrs.join(' ')}/>`);
  }

  /** Place d'un dessin de `w` × `h` étiré à la taille d'une opération. */
  private stretched(
    op: { x: number; y: number; width: number; height: number },
    w: number,
    h: number,
  ) {
    // Cinq décimales : une échelle arrondie au centième déplacerait le bord d'un grand dessin.
    const k = (v: number) => String(Number(v.toFixed(5)));
    return `transform="translate(${n(op.x)} ${n(op.y)}) scale(${k(op.width / w)} ${k(op.height / h)})"`;
  }

  /** Motif intégré : ses définitions une fois par fichier, puis son dessin. */
  private art(op: Extract<SceneOp, { type: 'art' }>) {
    const { art } = op;
    if (art.defs && !this.arts.has(art.defs)) {
      this.arts.add(art.defs);
      this.out.push(`<defs>${art.defs}</defs>`);
    }
    this.out.push(`<g ${this.stretched(op, art.width, art.height)}>${art.body}</g>`);
  }

  /** Image posée comme une décoration : écrite une fois, posée par `<use>` autant qu'il faut. */
  private picture(op: Extract<SceneOp, { type: 'image' }>) {
    const image = this.options.decorImages?.get(op.ref);
    if (!image) return;
    let id = this.pictures.get(op.ref);
    if (!id) {
      // Numérotée : aucun identifiant de pièce jointe n'entre dans le fichier.
      id = `${this.options.ids ?? ''}i${this.pictures.size + 1}`;
      this.pictures.set(op.ref, id);
      this.out.push(`<defs>${imageDef(id, image)}</defs>`);
    }
    this.out.push(
      `<g ${this.stretched(op, image.width, image.height)}>` +
        `<use xmlns:xlink="http://www.w3.org/1999/xlink" xlink:href="#${id}"/></g>`,
    );
  }

  /** Écrit une opération ; un groupe ouvre et ferme sa balise autour des siennes. */
  async op(op: SceneOp, step: () => Promise<void>): Promise<void> {
    switch (op.type) {
      case 'path':
        return this.path(op);
      case 'text':
        return this.text(op);
      case 'ink': {
        const d = inkPath(op.stroke);
        if (!d) return;
        const opacity = op.opacity < 1 ? ` fill-opacity="${op.opacity}"` : '';
        this.out.push(`<path d="${d}" fill="${escapeXml(op.color)}"${opacity}/>`);
        return step();
      }
      case 'art':
        return this.art(op);
      case 'image': {
        if (op.bare) return this.picture(op);
        const href = this.options.images?.get(op.ref);
        // Image absente : sa place reste (dessinée dessous par la scène), et l'export le dit.
        if (!href) return;
        const at = `x="${n(op.x)}" y="${n(op.y)}" width="${n(op.width)}" height="${n(op.height)}"`;
        // Une seule copie des données (une photo, c'est l'essentiel du fichier) : `xlink:href`, que
        // lisent SVG 1.1, les navigateurs, l'Aperçu rapide de macOS, les logiciels de dessin
        // d'avant SVG 2 et le moteur SVG de pdfmake ; `href` seul échapperait aux anciens.
        this.out.push(
          `<image xmlns:xlink="http://www.w3.org/1999/xlink" ${at} preserveAspectRatio="xMidYMid slice" ` +
            `xlink:href="${escapeXml(href)}"/>`,
        );
        return;
      }
      case 'icon': {
        const k = op.size / 24;
        this.out.push(
          `<g transform="matrix(${n(k)} 0 0 ${n(k)} ${n(op.x)} ${n(op.y)})" fill="none" stroke="${op.color}" ` +
            `stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round">` +
            op.paths.map((d) => `<path d="${escapeXml(d)}"/>`).join('') +
            '</g>',
        );
        return;
      }
      case 'pattern': {
        const id = `${this.options.ids ?? ''}p${++this.clips}`;
        const step = 32;
        const { rect } = op;
        this.out.push(
          `<defs><pattern id="${id}" patternUnits="userSpaceOnUse" x="0" y="0" width="${step}" height="${step}">` +
            `<path d="${patternTile(op.kind, step, 1)}" fill="${op.color}"/></pattern></defs>` +
            `<rect x="${n(rect.x0)}" y="${n(rect.y0)}" width="${n(rect.x1 - rect.x0)}" height="${n(rect.y1 - rect.y0)}" fill="url(#${id})"/>`,
        );
        return;
      }
      case 'group': {
        const attrs: string[] = [];
        if (op.matrix) {
          const [a, b, c, d, e, f] = op.matrix;
          if (a !== 1 || b || c || d !== 1)
            attrs.push(`transform="matrix(${[a, b, c, d, e, f].map(n).join(' ')})"`);
          else if (e || f) attrs.push(`transform="translate(${n(e)} ${n(f)})"`);
        }
        if (op.clip) {
          const id = `${this.options.ids ?? ''}c${++this.clips}`;
          const { x, y, width, height, radius } = op.clip;
          const r = Math.max(0, Math.min(radius, width / 2, height / 2));
          this.out.push(
            `<defs><clipPath id="${id}"><rect x="${n(x)}" y="${n(y)}" width="${n(width)}" height="${n(height)}"${r ? ` rx="${n(r)}"` : ''}/></clipPath></defs>`,
          );
          attrs.push(`clip-path="url(#${id})"`);
        }
        this.out.push(attrs.length ? `<g ${attrs.join(' ')}>` : '<g>');
        for (const child of op.ops) await this.op(child, step);
        this.out.push('</g>');
        return;
      }
    }
  }

  /**
   * Le corps de la scène (sans la balise racine), papier compris, en morceaux : un tableau
   * entier en fait des dizaines de mégaoctets, qu'un seul `join` figerait l'interface.
   */
  async parts(scene: Scene): Promise<string[]> {
    const { rect } = scene;
    const timer = this.options.timer ?? pace(this.options.signal);
    const step = async () => {
      if (timer.due()) await timer.pause();
    };
    this.out = [
      `<rect x="${n(rect.x0)}" y="${n(rect.y0)}" width="${n(rect.x1 - rect.x0)}" height="${n(rect.y1 - rect.y0)}" fill="${scene.paper}"/>`,
    ];
    for (const op of scene.ops) {
      await this.op(op, step);
      await step();
    }
    const parts = this.out;
    this.out = [];
    return parts;
  }

  /** Le corps de la scène en un seul texte (une page d'un PDF, une feuille imprimée). */
  async body(scene: Scene): Promise<string> {
    return (await this.parts(scene)).join('');
  }
}

/** La scène en SVG autonome, en morceaux à mettre bout à bout (un `Blob` les prend tels quels). */
export async function sceneSvgParts(scene: Scene, options: SvgOptions = {}): Promise<string[]> {
  const { rect } = scene;
  const width = rect.x1 - rect.x0;
  const height = rect.y1 - rect.y0;
  const body = await new SvgWriter(options).parts(scene);
  const size = options.size ?? { width: n(width), height: n(height) };
  return [
    '<?xml version="1.0" encoding="UTF-8"?>\n' +
      `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${n(rect.x0)} ${n(rect.y0)} ${n(width)} ${n(height)}" ` +
      `width="${size.width}" height="${size.height}">` +
      (options.title ? `<title>${escapeXml(options.title)}</title>` : ''),
    ...body,
    '</svg>\n',
  ];
}

/** La scène en SVG autonome. */
export async function sceneSvg(scene: Scene, options: SvgOptions = {}): Promise<string> {
  return (await sceneSvgParts(scene, options)).join('');
}
