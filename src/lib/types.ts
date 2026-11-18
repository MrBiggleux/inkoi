// Miroir TypeScript des types Rust de `inkoi-core` (sérialisés en camelCase).

/**
 * - document : blocs de texte (Notion / Craft)
 * - notebook : carnet manuscrit (GoodNotes)
 * - database : base de données avec vues tableau, kanban, calendrier
 * - spreadsheet : tableur avec formules et graphiques
 * - folder : dossier regroupant d'autres pages
 */
export type PageKind =
  'document' | 'notebook' | 'database' | 'spreadsheet' | 'folder' | 'diagram' | 'portfolio';

export interface PageSummary {
  id: string;
  parentId: string | null;
  title: string;
  icon: string | null;
  kind: PageKind;
  position: number;
  updatedAt: string;
}

/** Couverture d'une page, façon Notion. */
export interface PageCover {
  /** `gradient` : dégradé intégré (identifiant) ; `color` : couleur CSS ; `image` : adresse `https:` ou `data:`. */
  type: 'gradient' | 'color' | 'image';
  value: string;
  /** Position verticale de l'image, de 0 (haut) à 100 (bas). */
  y?: number;
  /** Hauteur du bandeau ; `medium` par défaut (pages enregistrées avant ce réglage). */
  height?: CoverHeight;
  /** Icône et titre posés sur la couverture plutôt que dessous. */
  title?: boolean;
}

export type CoverHeight = 'small' | 'medium' | 'large';

export interface Page extends PageSummary {
  /** Document ProseMirror (JSON) ou `NotebookContent`, `null` pour une page vierge. */
  content: unknown;
  cover?: PageCover | null;
  createdAt: string;
}

export interface NewPage {
  parentId: string | null;
  title: string;
  icon?: string | null;
  kind: PageKind;
}

export interface PagePatch {
  title?: string;
  icon?: string | null;
  parentId?: string | null;
  content?: unknown;
  position?: number;
  /** `null` retire la couverture. */
  cover?: PageCover | null;
}

/** Métadonnées d'une page (`page_meta`) : lues sans ouvrir la page (accueil, filtres). */
export interface PageMeta {
  pageId: string;
  pinned: boolean;
  /** Étiquettes nettoyées par le cœur (espaces, doublons sans tenir compte de la casse). */
  tags: string[];
  /** Apparence propre à la page (papier, police, accent…). */
  appearance: unknown;
}

export interface PageMetaPatch {
  pinned?: boolean;
  tags?: string[];
  /** `null` retire l'apparence propre. */
  appearance?: unknown;
}

/** Page à la corbeille, avec ses sous-pages (`pages` les compte toutes). */
export interface TrashEntry {
  pageId: string;
  parentId: string | null;
  title: string;
  icon: string | null;
  kind: PageKind;
  pages: number;
  deletedAt: string;
}

/** Réglage du délai de conservation de la corbeille, en jours (0 : jamais vidée). */
export const TRASH_RETENTION_KEY = 'trash.retentionDays';
export const DEFAULT_TRASH_RETENTION_DAYS = 30;

export interface InkPoint {
  x: number;
  y: number;
  /** Pression 0..1 */
  p: number;
}

export type InkTool = 'pen' | 'highlighter';

export interface InkStroke {
  id: string;
  tool: InkTool;
  color: string;
  size: number;
  points: InkPoint[];
}

export type PaperStyle =
  | 'blank'
  | 'lined'
  | 'linedWide'
  | 'college'
  | 'grid'
  | 'gridSmall'
  | 'dots'
  | 'graph'
  | 'isometric'
  | 'hexagon'
  | 'music'
  | 'tablature'
  | 'tasks'
  | 'cornell'
  | 'storyboard'
  | 'calligraphy';

export type PaperColor = 'white' | 'cream' | 'gray' | 'dark';

export interface NotebookContent {
  paper: PaperStyle;
  paperColor?: PaperColor;
  strokes: InkStroke[];
  /** Autocollants, washi tapes, tampons et images (#91), en unités de page. */
  decorations?: unknown[];
}
