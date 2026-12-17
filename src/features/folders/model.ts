import { defaultPalette, withAppearance } from '@/features/library/model';
import { BOOK_COVERS, type BookCoverId } from '@/features/theme/contentColors';
import type { PageKind, PageMeta, PageSummary } from '@/lib/types';

/**
 * Dossiers personnalisables (#86, maquette `a-light-dossier`) : couleur, vue, tri et épinglés
 * d'abord, gardés dans l'apparence du dossier (`page_meta.appearance.folder`, ADR 0010) et
 * synchronisés avec lui. L'icône (ou l'emoji) et la bannière sont celles de la page. Logique pure,
 * testée (`model.test.ts`).
 */

export const FOLDER_VIEWS = ['grid', 'list'] as const;
export type FolderView = (typeof FOLDER_VIEWS)[number];

/** `manual` : l'ordre du panneau Pages (glisser-déposer). */
export const FOLDER_SORTS = ['manual', 'recent', 'title', 'kind'] as const;
export type FolderSort = (typeof FOLDER_SORTS)[number];

export interface FolderSettings {
  /** Teinte choisie ; `null` : celle tirée de l'identifiant du dossier. */
  color: BookCoverId | null;
  view: FolderView;
  sort: FolderSort;
  pinnedFirst: boolean;
}

export const DEFAULT_FOLDER: FolderSettings = {
  color: null,
  view: 'grid',
  sort: 'manual',
  pinnedFirst: true,
};

const COLOR_IDS = BOOK_COVERS.map((c) => c.id);

/** Réglages d'un dossier lus dans son apparence ; une valeur inconnue reprend son défaut. */
export function folderSettings(appearance: unknown): FolderSettings {
  const raw = (appearance as { folder?: Partial<FolderSettings> } | null | undefined)?.folder;
  if (!raw || typeof raw !== 'object') return DEFAULT_FOLDER;
  return {
    color: COLOR_IDS.includes(raw.color as BookCoverId) ? (raw.color as BookCoverId) : null,
    view: FOLDER_VIEWS.includes(raw.view as FolderView) ? (raw.view as FolderView) : 'grid',
    sort: FOLDER_SORTS.includes(raw.sort as FolderSort) ? (raw.sort as FolderSort) : 'manual',
    pinnedFirst: typeof raw.pinnedFirst === 'boolean' ? raw.pinnedFirst : true,
  };
}

/**
 * Apparence avec les réglages du dossier changés. Seuls les écarts au défaut sont gardés : un
 * dossier revenu aux réglages par défaut n'a plus de ligne de métadonnées.
 */
export function withFolderSettings(appearance: unknown, patch: Partial<FolderSettings>): unknown {
  const next = { ...folderSettings(appearance), ...patch };
  const diff: Partial<FolderSettings> = {};
  for (const key of Object.keys(DEFAULT_FOLDER) as (keyof FolderSettings)[]) {
    if (next[key] !== DEFAULT_FOLDER[key]) Object.assign(diff, { [key]: next[key] });
  }
  return withAppearance(appearance, 'folder', Object.keys(diff).length ? diff : null);
}

/** Teinte d'un dossier : choisie, sinon tirée de son identifiant (toujours la même). */
export const folderPalette = (id: string, settings: FolderSettings) =>
  BOOK_COVERS.find((c) => c.id === settings.color) ?? defaultPalette(id);

const KIND_ORDER: PageKind[] = [
  'folder',
  'notebook',
  'document',
  'database',
  'spreadsheet',
  'diagram',
  'whiteboard',
  'project',
  'dashboard',
  'portfolio',
];

/**
 * Contenu d'un dossier dans l'ordre choisi, épinglés d'abord si demandé (tri stable : l'ordre
 * choisi est gardé dans chaque groupe). `children` arrive dans l'ordre manuel.
 */
export function arrange(
  children: readonly PageSummary[],
  settings: FolderSettings,
  metas: ReadonlyMap<string, PageMeta>,
  locale: string,
  untitled: string,
): PageSummary[] {
  const collator = new Intl.Collator(locale, { sensitivity: 'base', numeric: true });
  const byTitle = (a: PageSummary, b: PageSummary) =>
    collator.compare(a.title || untitled, b.title || untitled);
  const compare: Record<FolderSort, ((a: PageSummary, b: PageSummary) => number) | null> = {
    manual: null,
    recent: (a, b) => b.updatedAt.localeCompare(a.updatedAt),
    title: byTitle,
    kind: (a, b) => KIND_ORDER.indexOf(a.kind) - KIND_ORDER.indexOf(b.kind) || byTitle(a, b),
  };
  const sorted = [...children];
  const by = compare[settings.sort];
  if (by) sorted.sort(by);
  if (!settings.pinnedFirst) return sorted;
  const pinned = (p: PageSummary) => (metas.get(p.id)?.pinned ? 0 : 1);
  return sorted.sort((a, b) => pinned(a) - pinned(b));
}

/** Nombre de sous-dossiers et d'éléments (tous niveaux) sous un dossier, en un parcours. */
export function folderCounts(pages: readonly PageSummary[], folderId: string) {
  const children = new Map<string, PageSummary[]>();
  for (const p of pages) {
    if (!p.parentId) continue;
    const list = children.get(p.parentId);
    if (list) list.push(p);
    else children.set(p.parentId, [p]);
  }
  const direct = children.get(folderId) ?? [];
  let items = 0;
  const stack = [...direct];
  while (stack.length) {
    const page = stack.pop()!;
    items += 1;
    stack.push(...(children.get(page.id) ?? []));
  }
  return { folders: direct.filter((p) => p.kind === 'folder').length, items };
}
