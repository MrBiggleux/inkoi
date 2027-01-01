import type { NotionReport, Reimport } from './notionImport';

/*
 * Import d'une sauvegarde GoodNotes (#559) : miroir des types de `inkoi_core::goodnotes` et de
 * `src-tauri/src/goodnotes.rs`. La lecture, les règles (identité des carnets, réimport, fonds
 * gardés une fois) et l'écriture sont dans le cœur (ADR 0006) ; l'interface choisit le fichier
 * (dialogue natif, jeton), suit l'avancement et montre le bilan.
 *
 * Module sans dépendance (types seuls) : le moteur de démonstration peut l'importer.
 */

/** Sauvegarde choisie dans le dialogue : le jeton à rendre à l'import, son nom et son aperçu. */
export interface GoodnotesBackup {
  token: string;
  name: string;
  notebooks: number;
  folders: number;
  /** Taille des carnets, en octets. */
  bytes: number;
}

export interface GoodnotesImportRequest {
  opId: string;
  token: string;
  /** « Importé de GoodNotes — date », dans la langue de l'interface. */
  folderTitle: string;
  /** « Sans titre », pour un carnet ou un dossier sans nom. */
  untitled: string;
  spaceId?: string | null;
  /** Carnets déjà importés : les mettre à jour ; absent, ils restent tels quels. */
  reimport?: Reimport;
}

/** Avancement : carnet en cours (à partir de 1), pages lues de ce carnet. */
export interface GoodnotesProgress {
  notebook: number;
  notebooks: number;
  title: string;
  pagesDone: number;
  pages: number;
}

/** Ce que la sauvegarde contient et que cette version ne reprend pas encore. */
export interface GoodnotesNotTaken {
  strokes: number;
  texts: number;
  images: number;
  unknown: number;
  unreadablePages: number;
}

export type GoodnotesLineStatus =
  | 'created'
  | 'alreadyThere'
  | 'inTrash'
  | 'deletedInInkoi'
  | 'updated'
  | 'unchanged'
  | 'kept'
  | 'failed';

/** Ligne du bilan : un carnet. */
export interface GoodnotesLine {
  title: string;
  path: string;
  status: GoodnotesLineStatus;
  pages: number;
  pagesAdded: number;
  pagesUpdated: number;
  pagesKept: number;
  pagesDeleted: number;
  pagesMissing: number;
  pagesUnknown: number;
  backgroundsMissing: number;
  notTaken: GoodnotesNotTaken;
  /** Code de l'erreur d'un carnet `failed` (`goodnotes.truncated`, `goodnotes.diskFull`…). */
  error: string | null;
  pageId: string | null;
}

export type GoodnotesIssueCode =
  | 'suspiciousPath'
  | 'emptyFolder'
  | 'metaUnreadable'
  | 'duplicateNotebook'
  | 'folderIconUnknown'
  | 'backgroundMissing';

export interface GoodnotesIssue {
  page: string;
  code: GoodnotesIssueCode;
  detail: string;
}

/**
 * Bilan d'un import GoodNotes : les champs communs aux autres imports (`NotionReport`), puis
 * carnets, dossiers, pages, ce qui n'est pas repris, et une ligne par carnet.
 */
export interface GoodnotesReport extends Omit<
  NotionReport,
  'issues' | 'updated' | 'updatedIds' | 'kept' | 'unchanged'
> {
  issues: GoodnotesIssue[];
  /** Carnets mis à jour, gardés (pages modifiées dans Inkoi), déjà à jour. */
  updated: number;
  updatedIds: string[];
  kept: number;
  unchanged: number;
  attachmentsReused: number;
  notebooks: number;
  folders: number;
  notebookPages: number;
  notTaken: GoodnotesNotTaken;
  lines: GoodnotesLine[];
  cancelled: boolean;
  /** Arrêté par une erreur qui empêche la suite (disque plein) : son code. */
  stopped: string | null;
  /** Chemins des carnets que l'import n'a pas traités (annulation, disque plein). */
  remaining: string[];
}

/** Codes d'erreur d'un carnet que le bilan sait dire (`settings.goodnotes.errors.*`). */
export const LINE_ERRORS = [
  'zip',
  'missingEntry',
  'unsupportedVersion',
  'truncated',
  'malformed',
  'tooLarge',
  'unsupported',
  'io',
  'diskFull',
  'database',
] as const;
export type LineError = (typeof LINE_ERRORS)[number];

/** Code d'erreur d'une ligne ramené à une clé de traduction (`goodnotes.truncated` → `truncated`). */
export function lineError(code: string | null): LineError | null {
  if (!code) return null;
  const key = code.replace(/^goodnotes\./, '');
  return (LINE_ERRORS as readonly string[]).includes(key) ? (key as LineError) : 'io';
}

/** Total de ce qui n'est pas repris, tout compris. */
export const notTakenTotal = (n: GoodnotesNotTaken) =>
  n.strokes + n.texts + n.images + n.unknown + n.unreadablePages;
