import type { BookPart, BookRole } from '@/lib/types';

/**
 * Lecture du livre (demande de l'auteur) : règles pures du lecteur continu et du navigateur
 * d'une partie à l'autre.
 */

/** Rôles sans texte à relire : couverture, table des matières et index générés à l'export. */
const UNREAD: readonly BookRole[] = ['cover', 'toc', 'index'];

/** Parties lues dans le mode lecture : documents, hors couverture, table des matières et index. */
export function readableParts(parts: readonly BookPart[]): BookPart[] {
  return parts.filter((p) => p.kind === 'document' && !UNREAD.includes(p.role));
}

/** Voisines d'une partie dans le plan (navigateur) : précédente, suivante, rang. */
export function neighbours(parts: readonly BookPart[], id: string) {
  const index = parts.findIndex((p) => p.id === id);
  return {
    index,
    previous: index > 0 ? parts[index - 1] : null,
    next: index >= 0 && index < parts.length - 1 ? parts[index + 1] : null,
  };
}

/**
 * Les notes de chaque partie sont numérotées à partir de 1 : leurs ancres (`fn-1`, `fnref-1`)
 * reçoivent le préfixe de la partie, sinon un lien mènerait à la note d'une autre partie.
 */
export function prefixAnchors(html: string, prefix: string): string {
  return html
    .replace(/\bid="(fn-|fnref-)/g, `id="${prefix}-$1`)
    .replace(/\bhref="#(fn-|fnref-)/g, `href="#${prefix}-$1`);
}

/** Hauteur estimée d'une partie avant sa lecture (titre, puis environ 2,4 px par mot). */
export const estimateHeight = (part: BookPart) => 140 + Math.round(part.words * 2.4);

/** Dernière partie lue de chaque livre, gardée sur l'appareil (« reprendre la lecture »). */
const POSITION_KEY = 'inkoi.bookReader.position';
/** Taille du texte du lecteur (en pourcentage), gardée sur l'appareil. */
const SIZE_KEY = 'inkoi.bookReader.size';

export function loadPosition(bookId: string): string | null {
  try {
    const all = JSON.parse(localStorage.getItem(POSITION_KEY) ?? '{}') as Record<string, unknown>;
    const id = all[bookId];
    return typeof id === 'string' ? id : null;
  } catch {
    return null;
  }
}

export function savePosition(bookId: string, partId: string) {
  try {
    const all = JSON.parse(localStorage.getItem(POSITION_KEY) ?? '{}') as Record<string, unknown>;
    all[bookId] = partId;
    localStorage.setItem(POSITION_KEY, JSON.stringify(all));
  } catch {
    // Stockage indisponible : la lecture reprendra au début.
  }
}

export const READER_SIZES = [85, 100, 115, 130, 150] as const;

export function loadSize(): number {
  try {
    const value = Number(localStorage.getItem(SIZE_KEY));
    return (READER_SIZES as readonly number[]).includes(value) ? value : 100;
  } catch {
    return 100;
  }
}

export function saveSize(size: number) {
  try {
    localStorage.setItem(SIZE_KEY, String(size));
  } catch {
    // Sans stockage, la taille revient à 100 % à la prochaine ouverture.
  }
}
