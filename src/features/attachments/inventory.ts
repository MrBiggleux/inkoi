import { attachmentKind, extensionOf } from '@/lib/attachments';
import { imageTypeOfId } from '@/lib/attachmentId';
import type { AttachmentInventory, AttachmentStatus, AttachmentUse } from '@/lib/types';

/*
 * Vue « Pièces jointes » (M2.2) : ce qui se décide sur la liste rendue par le cœur. Le cœur dit
 * ce qui cite chaque fichier et son statut (ADR 0006) ; ici, seulement le tri, le filtre et la
 * recherche, sur une liste déjà en mémoire.
 */

export type AttachmentFilter = 'all' | 'orphan' | 'recent' | 'kept' | 'unknown';
export type AttachmentSort = 'date' | 'name' | 'size' | 'type' | 'citations';
export type AttachmentKindLabel = 'image' | 'pdf' | 'video' | 'audio' | 'file';

export const SORTS: AttachmentSort[] = ['date', 'name', 'size', 'type', 'citations'];
export const FILTERS: AttachmentFilter[] = ['all', 'orphan', 'recent', 'kept', 'unknown'];

/** Genre du fichier, lu sur l'extension de son identifiant (celle du vrai fichier). */
export function kindOf(id: string): AttachmentKindLabel {
  if (imageTypeOfId(id)) return 'image';
  return attachmentKind('', id, id);
}

/** Nom affiché : celui que donne ce qui le cite, sinon l'identifiant. */
export const displayName = (file: AttachmentUse) => file.name ?? file.id;

/** Fichiers de chaque filtre. */
export function counts(inventory: AttachmentInventory): Record<AttachmentFilter, number> {
  const of = (status: AttachmentStatus) =>
    inventory.files.filter((file) => file.status === status).length;
  return {
    all: inventory.files.length,
    orphan: of('orphan'),
    recent: of('recent'),
    kept: of('kept'),
    unknown: of('unknown'),
  };
}

/** Mots cherchés sans accents ni casse. */
const fold = (text: string) => text.normalize('NFD').replace(/\p{M}/gu, '').toLocaleLowerCase();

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
  const words = fold(options.query).split(/\s+/).filter(Boolean);
  const files = inventory.files.filter((file) => {
    if (options.filter !== 'all' && file.status !== options.filter) return false;
    if (!words.length) return true;
    const text = fold(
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
