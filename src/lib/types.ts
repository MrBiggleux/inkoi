// Miroir TypeScript des types Rust de `inkoi-core` (sérialisés en camelCase).
import type * as Core from './generated/core';

/*
 * Types du contrat générés depuis le modèle Rust (`src/lib/generated/core.ts`, #94) ; seuls les
 * champs que le cœur garde opaques (`cover`) sont précisés ici.
 */

/**
 * - document : blocs de texte (Notion / Craft)
 * - notebook : carnet manuscrit (GoodNotes)
 * - database : base de données avec vues tableau, kanban, calendrier
 * - spreadsheet : tableur avec formules et graphiques
 * - folder : dossier regroupant d'autres pages
 * - diagram, portfolio : diagrammes, collections de médias
 * - book : projet Livre, dont le contenu est la mise en page (ADR 0016)
 *
 * Une page écrite par une version plus récente peut porter un autre type : il arrive tel quel
 * (chaîne inconnue) et se lit par `kindInfo` / `isKnownKind` (`src/lib/pageKinds.ts`).
 */
export type PageKind = Core.PageKind;

export type PageSummary = Core.PageSummary;

/** Tableau de bord (C6.1) : résultat de la requête d'un widget, calculé par le cœur. */
export type WidgetResult = Core.WidgetResult;
export type SummaryGroup = Core.SummaryGroup;
export type SummaryRow = Core.SummaryRow;
export type SummaryColumn = Core.SummaryColumn;

/** Historique des versions des pages (V1.1, ADR 0018). */
export type VersionOrigin = Core.VersionOrigin;
export type VersionSummary = Core.VersionSummary;
export type PageVersion = Core.PageVersion;
export type VersionPolicy = Core.VersionPolicy;
export type VersionsUsage = Core.VersionsUsage;
/**
 * Tableau blanc (ADR 0023 §3) : régions lues à la demande et écriture par objets. La forme des
 * objets est décrite dans `docs/formats/whiteboard.md` ; le cœur les garde tels quels.
 */
export type RegionKey = Core.RegionKey;
export type WhiteboardBounds = Core.Bounds;
export type WhiteboardRegionSummary = Core.WhiteboardRegionSummary;
export type WhiteboardRegion = Core.WhiteboardRegion;
export type WhiteboardPlace = Core.WhiteboardPlace;
export type WhiteboardWrite = Core.WhiteboardWrite;
export type NewWhiteboard = Core.NewWhiteboard;
export type WhiteboardWritten = Core.WhiteboardWritten;
export type WhiteboardEnd = Core.WhiteboardEnd;
/** « Alléger les pages » (ADR 0020 §4 et §5) : poids d'une page et compte rendu d'une page allégée. */
export type PageWeight = Core.PageWeight;
export type LightenedPage = Core.LightenedPage;
export type LightenPlan = Core.LightenPlan;
/** Copie modifiable d'une page qui attend son journal (#649) : la page, avec sa couverture typée. */
export interface AwaitingCopy extends Omit<Core.AwaitingCopy, 'page'> {
  page: Page;
}
/** Place sur le disque et compactage de la base (M2.1). */
export type StorageUsage = Core.StorageUsage;
export type Compaction = Core.Compaction;
export type AttachmentInventory = Core.AttachmentInventory;
export type AttachmentUse = Core.AttachmentUse;
export type AttachmentStatus = Core.AttachmentStatus;
export type Citation = Core.Citation;
export type CitationPlace = Core.CitationPlace;
export type Unreadable = Core.Unreadable;
/** Nettoyage des pièces jointes (M2.3). */
export type Aside = Core.Aside;
export type AsideReport = Core.AsideReport;

/** Projets Livre (L1.2, ADR 0016) : mise en page, rôles des parties et plan. */
export type BookContent = Core.BookContent;
export type BookRole = Core.BookRole;
export type BookPart = Core.BookPart;
export type BookOutline = Core.BookOutline;
/** Mots écrits par jour et objectifs (L1.8). */
export type WritingDay = Core.WritingDay;
export type WritingStats = Core.WritingStats;

/** Connecteurs hors ligne (C3.2) : modification en attente et son état. */
export type OutboxItem = Core.OutboxItem;
export type OutboxStatus = Core.OutboxStatus;

/** Lecture GitHub, depuis le serveur ou, sans réseau, depuis la dernière réponse gardée. */
export interface GitHubRead<T> {
  value: T;
  fetchedAt: string;
  /** Réponse du cache : le réseau manquait. */
  offline: boolean;
}

/** Écriture GitHub envoyée (`value`), ou mise en attente faute de réseau (`queued`). */
export interface GitHubWrite<T> {
  value: T | null;
  queued: OutboxItem | null;
}

/** Bilan d'un rejeu des modifications en attente. */
export interface FlushReport {
  sent: number;
  conflicts: number;
  failed: number;
  /** Encore en attente : le réseau manque toujours. */
  remaining: number;
  offline: boolean;
}

/** Choix pour une modification en conflit ou en échec. */
export type OutboxChoice = 'retry' | 'force' | 'discard';

/** Manuscrit Word découpé en livre (L1.11) : titres repérés, plan validé, livre créé. */
export type HeadingSource = Core.HeadingSource;
export type HeadingRole = Core.HeadingRole;
export type ManuscriptHeading = Core.ManuscriptHeading;
export type ManuscriptOutline = Core.ManuscriptOutline;
export type ManuscriptPlan = Core.ManuscriptPlan;
export type ManuscriptImported = Core.ManuscriptImported;

/** Couverture d'une page, façon Notion. */
export interface PageCover {
  /**
   * `gradient` : dégradé intégré (identifiant) ; `color` : couleur CSS ; `image` : adresse `https:`,
   * `data:`, ou identifiant d'une pièce jointe (image venue du contenu de la page).
   */
  type: 'gradient' | 'color' | 'image';
  value: string;
  /** Position verticale de l'image, de 0 (haut) à 100 (bas). */
  y?: number;
  /** Hauteur du bandeau ; `medium` par défaut (pages enregistrées avant ce réglage). */
  height?: CoverHeight;
  /** Icône et titre posés sur la couverture plutôt que dessous. */
  title?: boolean;
  /**
   * Image venue du contenu de la page (« Mettre en couverture ») : ce qu'elle y avait et qu'une
   * couverture n'a pas, gardé pour son retour dans le contenu. Suit la couverture tant que son
   * image ne change pas.
   */
  image?: CoverImageKeep;
}

/** Attributs d'un bloc image sans équivalent sur une couverture, gardés avec elle. */
export interface CoverImageKeep {
  alt?: string;
  title?: string;
  caption?: string;
  /** Largeur choisie, en % de la colonne. */
  width?: number;
  /** Hauteur / largeur de l'image d'origine (exports Word et PDF). */
  ratio?: number;
  /**
   * Identifiant stable du bloc (`blockId`), s'il était cité depuis une autre page : la citation
   * retrouve le bloc quand l'image revient dans le contenu.
   */
  blockId?: string;
  /** Décoration du bloc (`blockFormat.ts`). */
  decoration?: string;
}

export type CoverHeight = 'small' | 'medium' | 'large';

/**
 * Page complète. `content` : document ProseMirror (JSON), `NotebookContent`…, `null` pour une
 * page vierge ; `schema` : version de sa forme (lecture seule au-delà de celle que l'on connaît).
 */
export interface Page extends Omit<Core.Page, 'cover'> {
  cover?: PageCover | null;
}

export type NewPage = Core.NewPage;

/** Espaces (E1.3, ADR 0017) : plusieurs arborescences dans la même base. */
export type Space = Core.Space;
export type NewSpace = Core.NewSpace;
export type SpacePatch = Core.SpacePatch;
/** Espace créé par la migration : son nom vide s'affiche traduit (« Personnel »). */
export const PERSONAL_SPACE = 'personal';

export interface PagePatch extends Omit<Core.PagePatch, 'cover'> {
  /** `null` retire la couverture. */
  cover?: PageCover | null;
}

/** Métadonnées d'une page (`page_meta`) : lues sans ouvrir la page (accueil, filtres). */
export type PageMeta = Core.PageMeta;
export type PageDescription = Core.PageDescription;

/** `appearance: null` retire l'apparence propre. */
export type PageMetaPatch = Core.PageMetaPatch;

/** Page à la corbeille, avec ses sous-pages (`pages` les compte toutes). */
export type TrashEntry = Core.TrashEntry;
/** État du journal verrouillable (#111) : jamais la clé. */
export type JournalStatus = Core.JournalStatus;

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

/**
 * Page d'un carnet (#2). Dans la page légère que l'interface reçoit, seule la première arrive
 * avec ses tracés ; les autres ont `strokeCount` et leurs tracés se lisent à leur affichage
 * (`getNotebookPages`). Une page enregistrée sans `strokes` garde les siens.
 */
export interface NotebookPage {
  id: string;
  /** Papier propre à la page ; absent : celui du carnet. */
  paper?: PaperStyle;
  paperColor?: PaperColor;
  strokes?: InkStroke[];
  /** Nombre de tracés, quand ils ne sont pas chargés. */
  strokeCount?: number;
  /** Autocollants, washi tapes, tampons et images (#91), en unités de page. */
  decorations?: unknown[];
  /** Images posées sous l'encre (#107), lues par `readImages`. */
  images?: unknown[];
  /** Zones de texte (#107), lues par `readTexts`. */
  texts?: unknown[];
  /** Page d'un PDF importé posée en fond (#108), lue par `readPdfBackground`. */
  pdf?: unknown;
  /**
   * Taille propre de la page (ADR 0022) : `{ width, height }` en points ; absente : un A4 en
   * portrait. L'écran la lit par `pageSize` (`features/ink/pageSize.ts`), seule fonction qui la
   * lise. Deux fonctions du même module l'écrivent (lot 4) : `sizeForPdf` pour une page créée
   * depuis un PDF, `sizeToCopy` pour une page vierge qui suit une autre page. Une page qui la
   * porte déjà la renvoie telle quelle, et c'est le cœur qui la valide.
   */
  size?: unknown;
}

/** Carnet (schéma 2, #2) : papier par défaut des nouvelles pages, puis les pages. */
export interface NotebookContent {
  paper: PaperStyle;
  paperColor?: PaperColor;
  /** Police des zones de texte (#107), une clé de `NOTEBOOK_FONTS`. */
  font?: string;
  pages: NotebookPage[];
}
