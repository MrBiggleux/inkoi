import type { NotebookPage } from '@/lib/types';
import {
  pdfFrame,
  readPdfBackground,
  type PageBox,
  type PdfBackground,
  type Rect,
} from './pdfBackground';

/**
 * Liens d'un PDF posé en fond d'un carnet (#562) : les onglets et le calendrier d'un planificateur
 * sont des liens internes, jusqu'à 100 000 par fichier. Rien n'est lu à l'ouverture : les liens
 * d'une page sont demandés à pdf.js quand elle arrive à l'écran en mode « Liens »
 * (`pdfPageLinks`, `pdfDocument.ts`), et la cible d'un lien n'est cherchée qu'à l'appui
 * (`resolvePdfPage`). Logique pure, testée sur de vrais PDF fabriqués pour l'essai.
 */

/** Actions nommées d'un lecteur de PDF que le carnet sait suivre. */
const NAMED_ACTIONS = ['NextPage', 'PrevPage', 'FirstPage', 'LastPage'] as const;
type NamedAction = (typeof NAMED_ACTIONS)[number];

export type PdfLinkTarget =
  /** Destination du PDF : un nom à chercher, ou la destination elle-même (page, puis cadrage). */
  | { kind: 'dest'; dest: string | readonly unknown[] }
  | { kind: 'action'; action: NamedAction }
  /** Lien sortant, déjà validé (`safeExternalUrl`). */
  | { kind: 'url'; url: string };

/** Lien vers une page du même PDF : les seuls que `resolvePdfPage` sait suivre. */
export type PdfInternalTarget = Exclude<PdfLinkTarget, { kind: 'url' }>;

export interface PdfLink {
  id: string;
  /** Zone du lien sur la page du carnet, en unités de page (comme l'encre). */
  rect: Rect;
  target: PdfLinkTarget;
}

/**
 * Liens gardés par page. Un calendrier annuel en porte quelques centaines ; au-delà, le fichier
 * est anormal et la page ne doit pas se couvrir de dizaines de milliers d'éléments.
 */
export const MAX_PAGE_LINKS = 2000;

/** Zone trop petite pour être visée (unités de page) : lien dégénéré ou hors de la page. */
const MIN_SIDE = 1;

/** Protocoles du Web ouverts hors de l'application ; un PDF ne lance ni fichier local ni script. */
const WEB = new Set(['http:', 'https:']);

/**
 * Adresse d'un lien sortant, normalisée ; `null` si elle n'est ni du Web ni un courriel.
 *
 * - Web : jamais d'identifiants dans l'adresse. `https://banque.exemple@autre.exemple/` mène à
 *   `autre.exemple`, mais se lit comme la banque : refusée. Les adresses locales (`localhost`,
 *   `127.0.0.1`…) restent permises, la confirmation montrant l'hôte.
 * - Courriel : les destinataires seulement. Copie cachée, sujet, corps ou pièce jointe
 *   (`?bcc=…&body=…&attach=…`) ne partent pas d'un PDF : ils sont retirés.
 */
export function safeExternalUrl(value: unknown): string | null {
  if (typeof value !== 'string' || !value || value.length > 2000) return null;
  try {
    const url = new URL(value);
    if (url.protocol === 'mailto:') return url.pathname ? `mailto:${url.pathname}` : null;
    if (!WEB.has(url.protocol) || url.username || url.password) return null;
    return url.href;
  } catch {
    return null;
  }
}

/**
 * Où mène un lien sortant déjà validé : l'hôte d'une adresse du Web (entier, port compris, en
 * punycode pour un nom international), les destinataires d'un courriel. La confirmation le
 * montre à part, avant l'adresse, dans son message : c'est lui qui dit où l'on va.
 */
export function externalPlace(url: string): { mail: boolean; place: string } {
  const parsed = new URL(url);
  return parsed.protocol === 'mailto:'
    ? { mail: true, place: parsed.pathname }
    : { mail: false, place: parsed.host };
}

const isNumber = (n: unknown): n is number => typeof n === 'number' && Number.isFinite(n);

function readTarget(annotation: Record<string, unknown>): PdfLinkTarget | null {
  // Même ordre que le lecteur de pdf.js : adresse, action nommée, puis destination. pdf.js ne
  // remplit `url` que pour une adresse absolue valide ; le reste (`unsafeUrl`) n'est jamais lu.
  if (annotation.url !== undefined) {
    const url = safeExternalUrl(annotation.url);
    return url ? { kind: 'url', url } : null;
  }
  const action = NAMED_ACTIONS.find((a) => a === annotation.action);
  if (action) return { kind: 'action', action };
  const dest = annotation.dest;
  if (typeof dest === 'string' && dest) return { kind: 'dest', dest };
  if (Array.isArray(dest) && dest.length) return { kind: 'dest', dest };
  return null;
}

/** Ordre de lecture : ligne par ligne, de gauche à droite. */
function readingOrder(links: PdfLink[]): PdfLink[] {
  const byTop = [...links].sort((a, b) => a.rect.y - b.rect.y || a.rect.x - b.rect.x);
  const rows: PdfLink[][] = [];
  for (const link of byTop) {
    const row = rows.at(-1);
    // Même ligne : le lien commence avant le milieu du premier de la ligne.
    if (row && link.rect.y < row[0].rect.y + row[0].rect.height / 2) row.push(link);
    else rows.push([link]);
  }
  return rows.flatMap((row) => row.sort((a, b) => a.rect.x - b.rect.x));
}

/**
 * Liens d'une page PDF, à partir de ses annotations lues par pdf.js. `toView` place un point du
 * PDF dans la page affichée à l'échelle 1 (rotation comprise, origine en haut à gauche) :
 * `convertToViewportPoint` de la vue de pdf.js. Les zones sont rendues en unités de page du
 * carnet, à la place que `pdfFrame` donne à la page PDF dans la page qui la porte (`page` : sa
 * taille, `pageSize`), et bornées à elle : les liens suivent le fond par la même fonction.
 */
export function readPdfLinks(
  annotations: unknown,
  view: { width: number; height: number },
  toView: (x: number, y: number) => ArrayLike<number>,
  bg: Pick<PdfBackground, 'width' | 'height'>,
  page: PageBox,
): PdfLink[] {
  if (!Array.isArray(annotations) || !(view.width > 0) || !(view.height > 0)) return [];
  const frame = pdfFrame(bg, page);
  const kx = frame.width / view.width;
  const ky = frame.height / view.height;
  const links: PdfLink[] = [];
  // Une même annotation peut être citée deux fois dans `/Annots` : un seul lien.
  const seen = new Set<string>();
  for (const [index, raw] of annotations.entries()) {
    if (links.length >= MAX_PAGE_LINKS) break;
    if (!raw || typeof raw !== 'object') continue;
    const annotation = raw as Record<string, unknown>;
    if (annotation.subtype !== 'Link') continue;
    const rect = annotation.rect;
    if (!Array.isArray(rect)) continue;
    const target = readTarget(annotation);
    if (!target) continue;
    const ref = typeof annotation.id === 'string' && annotation.id ? annotation.id : null;
    if (ref !== null && seen.has(ref)) continue;
    const [ax, ay] = Array.from(toView(rect[0], rect[1]));
    const [bx, by] = Array.from(toView(rect[2], rect[3]));
    if (![ax, ay, bx, by].every(isNumber)) continue;
    // Bornée à la page PDF : un lien qui déborde ne recouvre pas le papier autour.
    const left = Math.max(0, Math.min(ax, bx));
    const top = Math.max(0, Math.min(ay, by));
    const right = Math.min(view.width, Math.max(ax, bx));
    const bottom = Math.min(view.height, Math.max(ay, by));
    const zone = {
      x: frame.x + left * kx,
      y: frame.y + top * ky,
      width: (right - left) * kx,
      height: (bottom - top) * ky,
    };
    if (zone.width < MIN_SIDE || zone.height < MIN_SIDE) continue;
    if (ref !== null) seen.add(ref);
    // L'identifiant de pdf.js (« 12R ») ou, sans lui, le rang dans `/Annots` ; un « # » ne peut
    // pas venir de pdf.js, les deux ne se heurtent pas.
    links.push({ id: ref ?? `#${index}`, rect: zone, target });
  }
  return readingOrder(links);
}

/** Ce qu'il faut d'un document pdf.js pour lire les liens d'une page. */
export interface PdfPages {
  getPage(number: number): Promise<{
    getViewport(options: { scale: number }): {
      width: number;
      height: number;
      convertToViewportPoint(x: number, y: number): ArrayLike<number>;
    };
    getAnnotations(): Promise<unknown[]>;
  }>;
}

/**
 * Liens de la page PDF `bg`, et d'elle seule : pdf.js n'analyse que les annotations de la page
 * demandée (dans son worker), jamais celles du fichier entier. `size` : la taille de la page du
 * carnet qui porte ce fond.
 */
export async function readPageLinks(
  doc: PdfPages,
  bg: PdfBackground,
  size: PageBox,
): Promise<PdfLink[]> {
  const page = await doc.getPage(bg.page);
  const view = page.getViewport({ scale: 1 });
  return readPdfLinks(
    await page.getAnnotations(),
    view,
    (x, y) => view.convertToViewportPoint(x, y),
    bg,
    size,
  );
}

/** Ce qu'il faut d'un document pdf.js pour trouver la page d'une destination. */
export interface PdfDestinations {
  numPages: number;
  getDestination(id: string): Promise<unknown[] | null>;
  getPageIndex(ref: { num: number; gen: number }): Promise<number>;
}

const isRef = (v: unknown): v is { num: number; gen: number } =>
  !!v &&
  typeof v === 'object' &&
  Number.isInteger((v as { num?: unknown }).num) &&
  Number.isInteger((v as { gen?: unknown }).gen);

/**
 * Page du PDF (à partir de 1) visée par un lien interne posé sur la page `from`. `null` quand la
 * destination n'existe pas : nom inconnu, référence qui ne mène à aucune page, page hors du
 * fichier, PDF abîmé. L'appelant le dit ; il ne mène jamais ailleurs à la place.
 */
export async function resolvePdfPage(
  doc: PdfDestinations,
  target: PdfInternalTarget,
  from: number,
): Promise<number | null> {
  const inside = (n: number) => (Number.isInteger(n) && n >= 1 && n <= doc.numPages ? n : null);
  if (target.kind === 'action') {
    if (target.action === 'FirstPage') return inside(1);
    if (target.action === 'LastPage') return inside(doc.numPages);
    return inside(from + (target.action === 'NextPage' ? 1 : -1));
  }
  try {
    const dest =
      typeof target.dest === 'string' ? await doc.getDestination(target.dest) : target.dest;
    const page: unknown = dest?.[0];
    // Une référence vers l'objet de la page, ou (plus rare) son index à partir de 0.
    if (isRef(page)) return inside((await doc.getPageIndex(page)) + 1);
    return isNumber(page) ? inside(page + 1) : null;
  } catch {
    return null;
  }
}

/**
 * Page du carnet qui porte la page `pdfPage` du PDF `ref` : son index, ou -1 si le carnet ne la
 * porte plus (page supprimée). Les pages se cherchent par leur fond, pas par leur rang : elles
 * peuvent avoir été déplacées. Si le même PDF est là deux fois, la copie la plus proche de la
 * page d'où l'on part l'emporte ; à égale distance, la première du carnet.
 */
export function notebookPageOf(
  pages: readonly NotebookPage[],
  ref: string,
  pdfPage: number,
  from: number,
): number {
  let found = -1;
  for (const [index, page] of pages.entries()) {
    const pdf = readPdfBackground(page.pdf);
    if (pdf?.ref !== ref || pdf.page !== pdfPage) continue;
    if (found < 0 || Math.abs(index - from) < Math.abs(found - from)) found = index;
  }
  return found;
}

/** Page quittée en suivant un lien, et où l'on en était : décalage en unités de page. */
export interface TrailEntry {
  pageId: string;
  offset: number;
}

/** Pages d'origine gardées pour le retour ; au-delà, les plus anciennes sont oubliées. */
export const MAX_TRAIL = 50;

/** Fil du retour après un lien suivi depuis `entry`. */
export const trailAfter = (trail: readonly TrailEntry[], entry: TrailEntry): TrailEntry[] => [
  ...trail.slice(1 - MAX_TRAIL),
  entry,
];

/**
 * Où mène le retour : la dernière page d'origine encore dans le carnet (une page supprimée depuis
 * est passée), sa profondeur dans le fil et son rang ; `null` s'il n'y en a plus.
 */
export function lastOrigin(
  trail: readonly TrailEntry[],
  pages: readonly { id: string }[],
): { depth: number; index: number; entry: TrailEntry } | null {
  for (let depth = trail.length - 1; depth >= 0; depth--) {
    const index = pages.findIndex((p) => p.id === trail[depth].pageId);
    if (index >= 0) return { depth, index, entry: trail[depth] };
  }
  return null;
}

const area = (r: Rect) => r.width * r.height;

/**
 * Lien visé par un appui en `point` (unités de page). Dans une zone : ce lien (le plus petit
 * s'ils se recouvrent). À côté, au doigt ou au stylet : `reach` élargit chaque zone jusqu'à cette
 * taille (44 px à l'écran), et le lien le plus proche l'emporte, pour qu'une case de calendrier
 * étroite reste visable sans prendre les appuis de sa voisine. `reach` à 0 : la zone exacte.
 */
export function linkAt(
  links: readonly PdfLink[],
  point: { x: number; y: number },
  reach = 0,
): PdfLink | null {
  let best: PdfLink | null = null;
  let bestDistance = Infinity;
  for (const link of links) {
    const { x, y, width, height } = link.rect;
    const dx = Math.max(x - point.x, 0, point.x - (x + width));
    const dy = Math.max(y - point.y, 0, point.y - (y + height));
    // Marge de chaque côté pour atteindre `reach` ; nulle pour une zone déjà assez grande.
    if (dx > Math.max(0, (reach - width) / 2) || dy > Math.max(0, (reach - height) / 2)) continue;
    const distance = Math.hypot(dx, dy);
    if (
      distance < bestDistance ||
      (distance === bestDistance && area(link.rect) < area(best!.rect))
    ) {
      best = link;
      bestDistance = distance;
    }
  }
  return best;
}

/**
 * Adresse montrée d'un lien sortant : entière, coupée si elle est très longue, mais jamais avant
 * la fin de l'hôte (ni dans un courriel, réduit à ses destinataires) : la coupure ne peut pas
 * cacher où mène le lien.
 */
export function shownUrl(url: string, max = 240): string {
  const parsed = new URL(url);
  const keep = parsed.protocol === 'mailto:' ? url.length : parsed.origin.length;
  const end = Math.max(max, keep);
  return url.length > end ? `${url.slice(0, end)}…` : url;
}
