import { attachmentKind, extensionOf } from '@/lib/attachments';
import { imageTypeOfId } from '@/lib/attachmentId';
import type { AttachmentInventory, AttachmentStatus, AttachmentUse } from '@/lib/types';
import { foldTerms, foldText } from '@/lib/fold';

/*
 * Vue « Pièces jointes » (M2.2) : ce qui se décide sur la liste rendue par le cœur. Le cœur dit
 * ce qui cite chaque fichier, son statut et sa mise de côté (ADR 0006, M2.3) ; ici, seulement le
 * tri, le filtre et la recherche, sur une liste déjà en mémoire.
 */

export type AttachmentFilter = 'all' | 'orphan' | 'aside' | 'recent' | 'kept' | 'unknown' | 'decor';
export type AttachmentSort = 'date' | 'name' | 'size' | 'type' | 'citations';
export type AttachmentKindLabel = 'image' | 'pdf' | 'video' | 'audio' | 'file';

export const SORTS: AttachmentSort[] = ['date', 'name', 'size', 'type', 'citations'];
export const FILTERS: AttachmentFilter[] = [
  'all',
  'orphan',
  'aside',
  'recent',
  'kept',
  'unknown',
  'decor',
];

/** Réglage de la bibliothèque des décors (`store/decorLibrary.ts`), tel que le cœur le cite. */
export const DECOR_LIBRARY_KEY = 'decor.library';

/**
 * Image de la bibliothèque des décors (#663) : une collection de stickers en apporte des
 * centaines d'un coup, toutes citées par le même réglage. Le filtre « Décors » les isole.
 */
export const inDecorLibrary = (file: AttachmentUse) =>
  file.citations.some(
    (citation) => citation.place === 'settings' && citation.title === DECOR_LIBRARY_KEY,
  );

/** Une orpheline pas encore mise de côté : la seule qu'on puisse choisir pour le nettoyage. Le
 * cœur revoit le choix (ADR 0006) ; ceci ne décide que des cases montrées. */
export const selectable = (file: AttachmentUse) => file.status === 'orphan' && !file.aside;

/** Le fichier est-il dans ce filtre ? « Orphelines » laisse les mises de côté à leur filtre. */
function inFilter(file: AttachmentUse, filter: AttachmentFilter) {
  if (filter === 'all') return true;
  if (filter === 'aside') return !!file.aside;
  if (filter === 'orphan') return selectable(file);
  if (filter === 'decor') return inDecorLibrary(file);
  return file.status === filter;
}

/** Genre du fichier, lu sur l'extension de son identifiant (celle du vrai fichier). */
export function kindOf(id: string): AttachmentKindLabel {
  if (imageTypeOfId(id)) return 'image';
  return attachmentKind('', id, id);
}

/** Nom affiché : celui que donne ce qui le cite, sinon l'identifiant. */
export const displayName = (file: AttachmentUse) => file.name ?? file.id;

/** Fichiers de chaque filtre. */
export function counts(inventory: AttachmentInventory): Record<AttachmentFilter, number> {
  const of = (filter: AttachmentFilter) =>
    inventory.files.filter((file) => inFilter(file, filter)).length;
  return {
    all: inventory.files.length,
    orphan: of('orphan'),
    aside: of('aside'),
    recent: of('recent'),
    kept: of('kept'),
    unknown: of('unknown'),
    decor: of('decor'),
  };
}

/** Ordre des genres dans le tri par type : images, vidéos, sons, PDF, autres fichiers. */
const KIND_ORDER: AttachmentKindLabel[] = ['image', 'video', 'audio', 'pdf', 'file'];

/** Rang dans le tri par citations : les orphelines d'abord, puis les récentes, les inconnues, les
 * gardées, les citées. */
const RANK: Record<AttachmentStatus, number> = {
  orphan: 0,
  recent: 1,
  unknown: 2,
  kept: 3,
  cited: 4,
};
const citationRank = (file: AttachmentUse) => RANK[file.status];

/**
 * Fichiers à montrer : ceux du filtre dont le nom, l'identifiant ou ce qui les cite contient
 * chaque mot cherché, dans l'ordre demandé (le plus récent, le plus lourd, le moins cité
 * d'abord ; le nom et le type dans l'ordre alphabétique de la langue).
 */
export function visibleFiles(
  inventory: AttachmentInventory,
  options: { filter: AttachmentFilter; sort: AttachmentSort; query: string; locale: string },
): AttachmentUse[] {
  const words = foldTerms(options.query);
  const files = inventory.files.filter((file) => {
    if (!inFilter(file, options.filter)) return false;
    if (!words.length) return true;
    const text = foldText(
      [file.name ?? '', file.id, ...file.citations.map((citation) => citation.title)].join(' '),
    );
    return words.every((word) => text.includes(word));
  });
  const collator = new Intl.Collator(options.locale, { sensitivity: 'base', numeric: true });
  const byName = (a: AttachmentUse, b: AttachmentUse) =>
    collator.compare(displayName(a), displayName(b));
  const byDate = (a: AttachmentUse, b: AttachmentUse) =>
    (b.modified ?? '').localeCompare(a.modified ?? '');
  const compare: Record<AttachmentSort, (a: AttachmentUse, b: AttachmentUse) => number> = {
    date: (a, b) => byDate(a, b) || byName(a, b),
    name: (a, b) => byName(a, b) || byDate(a, b),
    size: (a, b) => b.size - a.size || byName(a, b),
    type: (a, b) =>
      KIND_ORDER.indexOf(kindOf(a.id)) - KIND_ORDER.indexOf(kindOf(b.id)) ||
      collator.compare(extensionOf(a.id), extensionOf(b.id)) ||
      byName(a, b),
    citations: (a, b) =>
      citationRank(a) - citationRank(b) || a.cited - b.cited || a.kept - b.kept || byName(a, b),
  };
  return files.sort(compare[options.sort]);
}
