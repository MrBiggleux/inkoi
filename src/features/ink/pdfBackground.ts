import { pageSize, type PageSize } from './pageSize';

/**
 * Fond PDF d'une page de carnet (#108) : une page d'un PDF importé, gardé en pièce jointe, posée
 * sous l'encre. La page PDF est « contenue » dans la page du carnet, à la taille de celle-ci
 * (`pageSize`, ADR 0022 §1) : centrée si elle est en portrait, en haut si elle est en paysage.
 * Sur une page sans taille propre (un A4 en portrait), la place libre sous un PDF en paysage sert
 * aux notes, comme sous une diapositive ; sur une page aux proportions de son PDF, le PDF remplit
 * la page. Il n'y a pas d'autre mode de placement. Logique pure, testée.
 */
export interface PdfBackground {
  /** Pièce jointe du PDF d'origine. */
  ref: string;
  /** Numéro de la page dans le PDF, à partir de 1. */
  page: number;
  /** Taille affichée de la page PDF (rotation comprise), en points. */
  width: number;
  height: number;
}

export interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** Pages d'un PDF importé, au plus : au-delà, le carnet deviendrait trop lourd à parcourir. */
export const MAX_PDF_PAGES = 1000;
/** Taille d'un PDF accepté. */
export const MAX_PDF_SIZE = 200 * 1024 * 1024;

const positive = (n: unknown): n is number => typeof n === 'number' && Number.isFinite(n) && n > 0;

/** Fond PDF lu (contenu d'une page) : `null` si absent ou invalide. */
export function readPdfBackground(value: unknown): PdfBackground | null {
  if (!value || typeof value !== 'object') return null;
  const v = value as Record<string, unknown>;
  if (typeof v.ref !== 'string' || !v.ref || v.ref.length > 200) return null;
  if (!Number.isInteger(v.page) || (v.page as number) < 1) return null;
  if (!positive(v.width) || !positive(v.height)) return null;
  return { ref: v.ref, page: v.page as number, width: v.width, height: v.height };
}

/** Largeur et hauteur d'une page de carnet, en unités : ce que rend `pageSize`. */
export type PageBox = Pick<PageSize, 'width' | 'height'>;

/** Page sans taille propre : la valeur par défaut des essais d'avant l'ADR 0022, gardés tels quels. */
const PLAIN_PAGE: PageBox = pageSize(null);

/**
 * Place de la page PDF sur la page du carnet, en unités de page. `page` : la taille de la page
 * qui la porte (`pageSize(page)`). Tout appelant la donne : un essai refuse l'appel sans elle
 * hors des essais (`pageSize.guard.test.ts`), où l'absence vaut une page sans taille propre.
 */
export function pdfFrame(
  bg: Pick<PdfBackground, 'width' | 'height'>,
  page: PageBox = PLAIN_PAGE,
): Rect {
  const scale = Math.min(page.width / bg.width, page.height / bg.height);
  const round = (n: number) => Math.round(n * 10) / 10;
  const width = round(bg.width * scale);
  const height = round(bg.height * scale);
  const x = round((page.width - width) / 2);
  const landscape = bg.width > bg.height;
  const y = landscape ? 0 : round((page.height - height) / 2);
  return { x, y, width, height };
}

/**
 * Parties de la page hors du PDF (au plus quatre bandes) : le papier n'y est dessiné qu'à
 * l'export, la page PDF d'origine couvrant le reste. `page` : comme pour `pdfFrame`.
 */
export function outsideFrame(frame: Rect, page: PageBox = PLAIN_PAGE): Rect[] {
  const bands: Rect[] = [
    { x: 0, y: 0, width: page.width, height: frame.y },
    {
      x: 0,
      y: frame.y + frame.height,
      width: page.width,
      height: page.height - frame.y - frame.height,
    },
    { x: 0, y: frame.y, width: frame.x, height: frame.height },
    {
      x: frame.x + frame.width,
      y: frame.y,
      width: page.width - frame.x - frame.width,
      height: frame.height,
    },
  ];
  return bands.filter((b) => b.width > 0.5 && b.height > 0.5);
}

/**
 * Le PDF d'une page la remplit-il (ADR 0022 §6) ? Vrai quand plus rien du papier ne se voit
 * autour de lui : aucune bande de plus d'une demi-unité, la règle des exports (`outsideFrame`),
 * pour que l'écran et le PDF annoté disent la même chose. C'est le cas d'une page à la taille de
 * son PDF, et d'un PDF en A4 portrait sur une page sans taille. Une page **partiellement**
 * remplie (PDF en paysage posé en haut d'un A4, page Letter d'avant, PDF plus étiré que les
 * bornes) garde son papier dans les bandes libres, et son choix.
 */
export function pdfFillsPage(page: { pdf?: unknown; size?: unknown }): boolean {
  const bg = readPdfBackground(page.pdf);
  if (!bg) return false;
  const size = pageSize(page);
  return outsideFrame(pdfFrame(bg, size), size).length === 0;
}

/**
 * Dessin d'une page PDF d'origine (non tournée, `width` × `height`) dans un rectangle de la page
 * de sortie, en points et origine en bas à gauche (pdf-lib). La page d'origine peut porter une
 * rotation (`/Rotate`, dans le sens horaire) : on la dessine tournée d'autant, pdf-lib tournant
 * dans le sens inverse.
 */
export function pdfPlacement(
  rotation: number,
  target: Rect,
): { x: number; y: number; width: number; height: number; rotate: number } {
  const r = (((Math.round(rotation / 90) * 90) % 360) + 360) % 360;
  const { x, y, width: W, height: H } = target;
  // Taille de la page d'origine dans la sortie : largeur et hauteur échangées à 90° et 270°.
  const [w, h] = r === 90 || r === 270 ? [H, W] : [W, H];
  switch (r) {
    case 90:
      return { x, y: y + H, width: w, height: h, rotate: -90 };
    case 180:
      return { x: x + W, y: y + H, width: w, height: h, rotate: -180 };
    case 270:
      return { x: x + W, y, width: w, height: h, rotate: -270 };
    default:
      return { x, y, width: w, height: h, rotate: 0 };
  }
}
