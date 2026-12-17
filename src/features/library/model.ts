import { BOOK_COVERS } from '@/features/theme/contentColors';
import type { PageKind, PageMeta, PageSummary } from '@/lib/types';

/**
 * Bibliothèque (#84) : quels carnets montrer, dans quel ordre, avec quelle couverture. Logique
 * pure, testée (`model.test.ts`) ; la vue est `Library.tsx`.
 */

/** Filtres par type ; `all` : tout sauf les dossiers (ils rangent, ils ne se lisent pas). */
export const LIBRARY_FILTERS = [
  'all',
  'notebook',
  'document',
  'data',
  'diagram',
  'project',
  'dashboard',
  'portfolio',
  'book',
] as const;
export type LibraryFilter = (typeof LIBRARY_FILTERS)[number];

export type LibrarySort = 'recent' | 'title' | 'kind';
export type LibraryMode = 'covers' | 'list';

const FILTER_KINDS: Record<Exclude<LibraryFilter, 'all'>, PageKind[]> = {
  notebook: ['notebook'],
  document: ['document'],
  data: ['database', 'spreadsheet'],
  // Diagrammes et tableaux blancs : les pages où l'on dessine des schémas.
  diagram: ['diagram', 'whiteboard'],
  project: ['project'],
  dashboard: ['dashboard'],
  portfolio: ['portfolio'],
  book: ['book'],
};

export const matchesFilter = (page: PageSummary, filter: LibraryFilter) =>
  page.kind !== 'folder' && (filter === 'all' || FILTER_KINDS[filter].includes(page.kind));

const KIND_ORDER: PageKind[] = [
  'notebook',
  'document',
  'database',
  'spreadsheet',
  'diagram',
  'whiteboard',
  'project',
  'dashboard',
  'portfolio',
  'book',
  'folder',
];

/** Livres de la bibliothèque, filtrés et triés (le titre compare selon la langue). */
export function shelve(
  pages: readonly PageSummary[],
  filter: LibraryFilter,
  sort: LibrarySort,
  locale: string,
  untitled: string,
): PageSummary[] {
  return sortBooks(
    pages.filter((p) => matchesFilter(p, filter)),
    sort,
    locale,
    untitled,
  );
}

/** Livres triés (dossier intelligent, #99, ou filtre par type). */
export function sortBooks(
  pages: readonly PageSummary[],
  sort: LibrarySort,
  locale: string,
  untitled: string,
): PageSummary[] {
  const collator = new Intl.Collator(locale, { sensitivity: 'base', numeric: true });
  const title = (p: PageSummary) => p.title || untitled;
  const byRecent = (a: PageSummary, b: PageSummary) => b.updatedAt.localeCompare(a.updatedAt);
  const byTitle = (a: PageSummary, b: PageSummary) => collator.compare(title(a), title(b));
  const compare =
    sort === 'recent'
      ? byRecent
      : sort === 'title'
        ? byTitle
        : (a: PageSummary, b: PageSummary) =>
            KIND_ORDER.indexOf(a.kind) - KIND_ORDER.indexOf(b.kind) || byTitle(a, b);
  return [...pages].sort(compare);
}

/** Pages épinglées, dans l'ordre de la bibliothèque. */
export const pinnedOf = (books: readonly PageSummary[], metas: ReadonlyMap<string, PageMeta>) =>
  books.filter((p) => metas.get(p.id)?.pinned);

/** Pages récentes (pour les miniatures), toutes catégories confondues, hors dossiers. */
export const recentOf = (pages: readonly PageSummary[], count: number) =>
  [...pages]
    .filter((p) => p.kind !== 'folder')
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
    .slice(0, count);

/** Motifs de couverture, dessinés en CSS avec l'ombre de la couleur (`library.css`). */
export const BOOK_PATTERNS = ['linen', 'dots', 'waves', 'grid', 'plain'] as const;
export type BookPattern = (typeof BOOK_PATTERNS)[number];

/**
 * Face d'une couverture (#85) : teinte et motif, image importée (pièce jointe), dessin au
 * stylet, ou aperçu de la dernière page du carnet.
 */
export const COVER_STYLES = ['color', 'image', 'drawing', 'page'] as const;
export type CoverStyle = (typeof COVER_STYLES)[number];

/** Trait d'une couverture dessinée, en coordonnées de la couverture (132 × 180). */
export interface CoverStroke {
  color: string;
  width: number;
  points: [number, number][];
}

export const COVER_WIDTH = 132;
export const COVER_HEIGHT = 180;

export interface BookCover {
  base: string;
  shade: string;
  label: string;
  ink: string;
  pattern: BookPattern;
  style: CoverStyle;
  /** Pièce jointe de l'image (`style: 'image'`). */
  image?: string;
  /** Traits du dessin (`style: 'drawing'`). */
  drawing?: CoverStroke[];
}

const isColor = (v: unknown): v is string => typeof v === 'string' && /^#[0-9a-f]{6}$/i.test(v);

/** Traits valides d'un dessin enregistré (bornés : pas de dessin démesuré dans les métadonnées). */
export function readStrokes(value: unknown): CoverStroke[] {
  if (!Array.isArray(value)) return [];
  const inside = (p: unknown): p is [number, number] =>
    Array.isArray(p) &&
    p.length === 2 &&
    p.every((n) => typeof n === 'number' && Number.isFinite(n)) &&
    p[0] >= -10 &&
    p[0] <= COVER_WIDTH + 10 &&
    p[1] >= -10 &&
    p[1] <= COVER_HEIGHT + 10;
  return value
    .filter(
      (s): s is CoverStroke =>
        !!s &&
        isColor((s as CoverStroke).color) &&
        typeof (s as CoverStroke).width === 'number' &&
        Array.isArray((s as CoverStroke).points),
    )
    .slice(0, MAX_STROKES)
    .map((s) => ({
      color: s.color,
      width: Math.min(12, Math.max(0.5, s.width)),
      points: s.points.filter(inside).slice(0, MAX_POINTS),
    }))
    .filter((s) => s.points.length > 0);
}

/** Bornes d'un dessin de couverture (traits, points par trait). */
export const MAX_STROKES = 200;
export const MAX_POINTS = 400;

/** Empreinte stable d'un identifiant (FNV-1a) : la même page garde sa couverture. */
function hash(text: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

/** Teinte tirée d'un identifiant, toujours la même (livres, pochettes des dossiers). */
export const defaultPalette = (id: string) => BOOK_COVERS[hash(id) % BOOK_COVERS.length];

/**
 * Couverture d'un livre : celle choisie dans son apparence (`page_meta.appearance.cover`,
 * éditeur de couverture, #85) si elle est valide, sinon une couverture tirée de son
 * identifiant, toujours la même.
 */
export function bookCover(id: string, appearance?: unknown): BookCover {
  const chosen = (appearance as { cover?: Partial<BookCover> } | null | undefined)?.cover;
  const h = hash(id);
  const palette = BOOK_COVERS[h % BOOK_COVERS.length];
  const pattern = BOOK_PATTERNS[(h >>> 8) % BOOK_PATTERNS.length];
  const style = COVER_STYLES.includes(chosen?.style as CoverStyle)
    ? (chosen!.style as CoverStyle)
    : 'color';
  const image = typeof chosen?.image === 'string' && chosen.image ? chosen.image : undefined;
  const drawing = readStrokes(chosen?.drawing);
  return {
    // Image ou dessin manquant : retour à la teinte.
    style:
      (style === 'image' && !image) || (style === 'drawing' && !drawing.length) ? 'color' : style,
    ...(image && { image }),
    ...(drawing.length && { drawing }),
    base: isColor(chosen?.base) ? chosen.base : palette.base,
    shade: isColor(chosen?.shade) ? chosen.shade : palette.shade,
    label: isColor(chosen?.label) ? chosen.label : palette.label,
    ink: isColor(chosen?.ink) ? chosen.ink : palette.ink,
    pattern: BOOK_PATTERNS.includes(chosen?.pattern as BookPattern)
      ? (chosen!.pattern as BookPattern)
      : pattern,
  };
}

/** Chemin SVG lissé d'un trait (milieux des segments, courbes quadratiques). */
export function strokeD(points: [number, number][]): string {
  if (points.length === 1) {
    const [x, y] = points[0];
    return `M${x} ${y}l0.01 0`;
  }
  let d = `M${points[0][0]} ${points[0][1]}`;
  for (let i = 1; i < points.length - 1; i++) {
    const [x, y] = points[i];
    const [nx, ny] = points[i + 1];
    d += ` Q${x} ${y} ${(x + nx) / 2} ${(y + ny) / 2}`;
  }
  const [lx, ly] = points[points.length - 1];
  return `${d} L${lx} ${ly}`;
}

/**
 * Apparence d'une page avec une de ses parties (`cover`, `folder`…) remplacée, ou retirée
 * (`null`), les autres gardées ; `null` si plus rien ne reste.
 */
export function withAppearance(appearance: unknown, key: string, value: unknown): unknown {
  const rest = { ...((appearance as Record<string, unknown> | null) ?? {}) };
  delete rest[key];
  const next = value ? { ...rest, [key]: value } : rest;
  return Object.keys(next).length ? next : null;
}

/** Apparence avec la couverture remplacée (ou retirée : `null`). */
export const withCover = (appearance: unknown, cover: Partial<BookCover> | null): unknown =>
  withAppearance(appearance, 'cover', cover);

/** Nombre de livres par rangée pour une largeur disponible. */
export const columnsFor = (width: number, bookWidth: number, gap: number) =>
  Math.max(1, Math.floor((width + gap) / (bookWidth + gap)));

/**
 * Navigation au clavier dans une grille de `count` livres sur `columns` colonnes : flèches,
 * Origine et Fin (de la rangée), Ctrl+Origine et Ctrl+Fin (de la grille), Page précédente et
 * suivante (`page` rangées). `null` : touche sans effet.
 */
export function gridMove(
  index: number,
  key: string,
  count: number,
  columns: number,
  { ctrl = false, page = 3 } = {},
): number | null {
  if (count === 0) return null;
  const row = Math.floor(index / columns);
  const clamp = (i: number) => Math.max(0, Math.min(count - 1, i));
  switch (key) {
    case 'ArrowRight':
      return clamp(index + 1);
    case 'ArrowLeft':
      return clamp(index - 1);
    case 'ArrowDown':
      return index + columns < count ? index + columns : index;
    case 'ArrowUp':
      return index - columns >= 0 ? index - columns : index;
    case 'Home':
      return ctrl ? 0 : row * columns;
    case 'End':
      return ctrl ? count - 1 : clamp(row * columns + columns - 1);
    case 'PageDown':
      return clamp(index + columns * page);
    case 'PageUp':
      return clamp(index - columns * page);
    default:
      return null;
  }
}

export interface ThumbLine {
  heading: boolean;
  text: string;
}

/** Premiers blocs de texte d'un document ProseMirror. */
export function documentLines(content: unknown, max = 7): ThumbLine[] {
  const lines: ThumbLine[] = [];
  const text = (node: unknown): string => {
    const n = node as { text?: string; content?: unknown[] };
    return n?.text ?? (n?.content ?? []).map(text).join('');
  };
  const visit = (node: unknown) => {
    if (lines.length >= max || !node || typeof node !== 'object') return;
    const n = node as { type?: string; content?: unknown[] };
    if (n.type === 'heading' || n.type === 'paragraph') {
      const value = text(n).trim();
      if (value) lines.push({ heading: n.type === 'heading', text: value });
      return;
    }
    n.content?.forEach(visit);
  };
  visit(content);
  return lines;
}
