import type { Reply } from '@bestiaire/ai';
import type {
  AiConverseRequest,
  AiToolResult,
  AiTools,
  ToolDecision,
  ToolLogEntry,
} from '../ai/tools';
import type { AiRequest, AiService, AiStatus, AiText, CopilotStatus } from '../ai/types';
import type { ArchiveManifest, ImportReport } from '../archive';
import type { ConnectorInfo } from '../connectors';
import type { McpServerInfo } from '../mcpServer';
import type { LinkPreview } from '../links';
import type { CraftImportRequest, CraftProgress } from '../craft';
import type {
  GoodnotesBackup,
  GoodnotesImportRequest,
  GoodnotesProgress,
  GoodnotesReport,
} from '../goodnotes';
import type { NotionImportRequest, NotionProgress } from '../notion';
import type { NotionReport, Reimport } from '../notionImport';
import type { LinkSource, RowHit, RowLabel, RowRef } from '../pageLinks';
import type { OneNoteImportRequest, OneNoteProgress } from '../onenote';
import { isTauri } from '../platform';
import type { FinishedRecording, Recording } from '../recordings';
import type {
  TranscribeLanguage,
  TranscribeModel,
  TranscribeProgress,
  Transcript,
} from '../transcribe';
import type { ShellChunk, ShellResult, ShellRunRequest } from '../shell';
import type {
  ConnectRequest,
  DestinationInfo,
  FolderInfo,
  ForeignFiles,
  RelocateProgress,
  RelocateRequest,
  OldFolderResult,
  RelocateResult,
  SyncReport,
  SyncStatus,
} from '../sync';
import type { RecipeBookRequest, WebRecipe } from '../recipes';
import type { RowPreview } from '../rowContent';
import type { SearchHit } from '../searchText';
import type { BackgroundSettings, ReminderNotice, ReminderTexts, TaskItem } from '../tasks';
import type { InstallOutcome, UpdateInfo } from '../updates';
import type { LibraryChange, LibraryChanged } from '@/features/decor/collections';
import { readAfterWrite } from './readAfterWrite';
import { trackWrites } from './writesInFlight';
import type {
  BookOutline,
  WritingStats,
  ManuscriptImported,
  ManuscriptOutline,
  ManuscriptPlan,
  FlushReport,
  GitHubRead,
  GitHubWrite,
  InkStroke,
  JournalStatus,
  LightenedPage,
  LightenPlan,
  AwaitingCopy,
  StorageUsage,
  Compaction,
  AttachmentInventory,
  AsideReport,
  NewPage,
  OutboxChoice,
  OutboxItem,
  Page,
  PageCover,
  PageMeta,
  PageMetaPatch,
  PagePatch,
  PageSummary,
  PageWeight,
  NewSpace,
  Space,
  SpacePatch,
  TrashEntry,
  PageVersion,
  VersionOrigin,
  VersionSummary,
  VersionsUsage,
  WidgetResult,
  RegionKey,
  WhiteboardRegion,
  WhiteboardWrite,
  WhiteboardWritten,
  NewWhiteboard,
} from '../types';

export * from './errors';

/**
 * Contrat interface ↔ moteur (ADR 0004) : le seul point d'accès au moteur. Deux
 * implémentations : `tauri.ts` (cœur Rust, commandes de `src-tauri/src/`) et `demo.ts`
 * (navigateur, données simulées en mémoire, ADR 0002). Ajouter une commande touche
 * aussi `src-tauri/src/commands.rs` (et `generate_handler!`), `src-tauri/build.rs` et
 * `src-tauri/permissions/`.
 *
 * Les échecs sont rejetés en `EngineError` (`{ code, subject?, detail? }`) : les afficher avec
 * `describeError`.
 */
/** État Yjs d'un document (#101). */
export interface DocState {
  updates: string[];
  awaiting: boolean;
}

/**
 * Mots et formats qu'un livre écrit lui-même, dans sa langue (#718, `inkoi_book::cards::Texts`),
 * préparés par `bookTexts` (`src/features/book/bookTexts.ts`).
 */
export interface BookTexts {
  /** « {weekday} {day} {month} {year} ». */
  fullDate: string;
  shortDate: string;
  monthYear: string;
  /** « {day} à {time} ». */
  dateTime: string;
  /** Janvier d'abord. */
  months: string[];
  /** Lundi d'abord. */
  weekdays: string[];
  decimal: string;
  /** Séparateur des milliers. */
  group: string;
  /** Octets, kilo, méga, giga. */
  sizes: string[];
  /** « Personnes : {count} ». */
  servings: string;
  /** Fichier sans nom, page sans titre. */
  file: string;
  page: string;
  tracker: Record<'habit' | 'mood' | 'reading' | 'days' | 'total' | 'average', string>;
  jira: Record<'board' | 'mine' | 'filter' | 'query', string>;
  github: Record<
    'open' | 'closed' | 'notPlanned' | 'review' | 'authored' | 'assigned' | 'watched',
    string
  >;
  confluence: Record<'favorites' | 'watched', string>;
}

/** Demande d'aperçu ou d'export d'un livre (L1.5). */
export interface BookExportRequest {
  opId: string;
  bookId: string;
  /** Langue de l'interface, si le livre n'en déclare pas. */
  language: string;
  /** « Table des matières » dans la langue de l'interface. */
  contentsLabel: string;
  /** « Sans titre » : source d'une citation dont la page n'a pas de nom. */
  untitledLabel: string;
  /** Mots et formats des dates et des cartes, dans la langue du livre. */
  texts: BookTexts;
  /** Tableaux blancs, diagrammes et dessins rendus en images, par clé (`bookFigures`). */
  figures?: Record<string, RenderedFigure>;
}

/**
 * Tableau blanc, diagramme ou dessin d'un livre, que l'interface rend pour l'export (#700, #709) ;
 * ou citation sans bloc à montrer (`blockRef` avec `issue` et `title`), vue de base ou portfolio
 * (#718), à dire par une phrase ; ou calcul (`calc`), dont le cœur n'a pas le résultat.
 */
export interface BookFigure {
  key: string;
  /** Le bloc, réduit à ce qu'il montre. */
  block: { type: string; attrs?: Record<string, unknown> };
  /** Nombre de blocs du livre qui la montrent. */
  count: number;
  /** Titres des parties où elle paraît. */
  parts: string[];
}

/** Une figure rendue : une image, ou la phrase qui la remplace ; ni l'une ni l'autre si elle est vide. */
export interface RenderedFigure {
  /** Image en `data:`. */
  src?: string;
  alt?: string;
  caption?: string;
  /** Pour cent de la colonne de texte ; le cœur rétrécit ce qui dépasserait la page. */
  width?: number;
  /** Hauteur sur largeur. */
  ratio?: number;
  text?: string;
  /** Résultat d'un calcul, écrit après son expression. */
  result?: string;
}

/** Avancement : parties lues (`assemble`), composition (`compose`), fin (`done`). */
export interface BookProgress {
  step: 'assemble' | 'compose' | 'done';
  done: number;
  total: number;
}

export interface BookPreview {
  /** Nombre total de pages du livre composé. */
  pages: number;
  /** Premières pages, en SVG (affichées en `<img>` : aucun script n'y est exécuté). */
  svg: string[];
}

/** État du trousseau de la session (`secrets_status`, `src-tauri/src/secrets.rs`). */
export interface SecretsStatus {
  /** Une lecture a été refusée ou a échoué : des secrets manquent jusqu'au lancement suivant. */
  unread: boolean;
  /** Copie de l'élément des secrets illisible (Trousseaux d'accès, service « Inkoi »). */
  quarantine: string | null;
}

export interface Backend {
  /* Pages */
  listPages(): Promise<PageSummary[]>;
  getPage(id: string): Promise<Page>;
  /**
   * Crée une page. À la racine, dans l'espace `spaceId` (l'espace par défaut sans lui) ; une
   * sous-page prend toujours l'espace de son parent (E1.3).
   */
  createPage(input: NewPage, spaceId?: string | null): Promise<Page & { spaceId: string }>;
  updatePage(id: string, patch: PagePatch): Promise<Page>;
  /**
   * Range la page sous `parentId` (`null` : racine), juste avant la sœur `beforeId`, ou à la
   * fin si `beforeId` est `null`. Le moteur calcule la position et refuse un cycle.
   */
  /**
   * Titre, icône, couverture, parent ou position, sans contenu (`patch.content` refusé) : rend
   * le résumé, sans relire ni renvoyer le contenu.
   */
  updatePageFields(id: string, patch: Omit<PagePatch, 'content'>): Promise<PageSummary>;
  movePage(id: string, parentId: string | null, beforeId: string | null): Promise<PageSummary>;
  /** Range une page et sa branche à la racine d'un espace, à la fin (E1.3). */
  movePageToSpace(id: string, spaceId: string): Promise<PageSummary>;

  /* Espaces (E1.3, ADR 0017) : le cœur tient l'espace de chaque page, sous-pages comprises. */
  /** Dans leur ordre, avec leur nombre de pages. */
  listSpaces(): Promise<Space[]>;
  createSpace(input: NewSpace): Promise<Space>;
  updateSpace(id: string, patch: SpacePatch): Promise<Space>;
  /** Range les espaces dans l'ordre donné ; ceux qui manquent suivent. */
  reorderSpaces(ids: string[]): Promise<Space[]>;
  /** Supprime un espace vide ; refuse un espace qui a des pages et le dernier espace. */
  deleteSpace(id: string): Promise<void>;
  /**
   * Range plusieurs pages sous `parentId`, dans l'ordre donné, avant `beforeId` ou à la fin, en
   * une transaction. Une page dont un ancêtre est aussi dans la liste reste sous lui.
   */
  movePages(
    ids: string[],
    parentId: string | null,
    beforeId: string | null,
  ): Promise<PageSummary[]>;
  /** Met la page et ses sous-pages à la corbeille (restaurables). */
  deletePage(id: string): Promise<void>;
  /**
   * Pages qui citent `pageId` (mention ou bloc « page »), elle-même exclue, dans l'ordre de
   * l'arborescence. Lues dans l'index du cœur (#96), sans relire les documents.
   */
  backlinks(pageId: string): Promise<string[]>;
  /**
   * Ce qui cite une page, ou l'une de ses lignes (`rowId`, ADR 0021 §5), dans l'ordre de
   * l'arborescence. Chaque source est une page, ou la ligne d'une base dont le contenu porte le
   * lien : une base qui ne cite que par ses lignes est remplacée par ces lignes. Lu dans les
   * index du cœur.
   */
  linkSources(pageId: string, rowId?: string | null): Promise<LinkSource[]>;
  /**
   * Titre et icône de lignes citées (mention, bloc « page », rétrolien), dans l'ordre demandé ;
   * `null` pour une ligne qui n'existe plus. Un seul appel pour toutes les lignes d'un document,
   * sans charger leurs bases.
   */
  rowLabels(rows: RowRef[]): Promise<(RowLabel | null)[]>;
  /**
   * Lignes de base à citer (« [[ », ADR 0021 §5) : celles dont le texte contient tous les mots
   * (le dernier en début de mot), les mieux classées d'abord. Plusieurs lignes d'une même base,
   * là où `searchPages` ne garde qu'un passage par page. Lues dans l'index de recherche.
   */
  searchRows(query: string, limit?: number): Promise<RowHit[]>;
  /**
   * Plan d'un livre (L1.2, ADR 0016) : ses parties dans l'ordre de l'arbre, leur rôle
   * (`page_meta.appearance.bookRole`, chapitre par défaut) et leurs mots, lus sans relire les
   * contenus.
   */
  bookOutline(bookId: string): Promise<BookOutline>;
  /**
   * Aperçu d'un livre (L1.5) : ses `count` premières pages composées par Typst, en SVG, et le
   * nombre total de pages. Hors du fil de l'interface ; annulable par `bookCancel`.
   */
  bookPreview(
    request: BookExportRequest,
    count: number,
    onProgress?: (progress: BookProgress) => void,
  ): Promise<BookPreview>;
  /**
   * Tableaux blancs, diagrammes et dessins du livre, blocs cités compris, et citations dont le bloc
   * manque, dans l'ordre de lecture, chacun une fois (#700, #709). Un
   * aperçu ou un export qui les reçoit rendus échoue en `bookFiguresChanged` si l'un d'eux a
   * changé entre-temps.
   */
  bookFigures(bookId: string): Promise<BookFigure[]>;
  /** PDF du livre mis en page (L1.5, Typst) : notes, table des matières, en-têtes, polices. */
  bookExportPdf(
    request: BookExportRequest,
    onProgress?: (progress: BookProgress) => void,
  ): Promise<Blob>;
  /**
   * EPUB 3 du livre (L1.6) : même assemblage que le PDF, un fichier XHTML par partie, table des
   * matières de la liseuse, notes en fin de chapitre ; la police reste celle du lecteur.
   */
  bookExportEpub(
    request: BookExportRequest,
    onProgress?: (progress: BookProgress) => void,
  ): Promise<Blob>;
  /**
   * Mots écrits par jour (L1.8) sur les `days` derniers jours, dans un livre (`scopeId`) ou dans
   * tout l'espace (`null`), et série de jours d'écriture. Compte tenu par le cœur à chaque
   * enregistrement de l'éditeur ; jamais pour une entrée scellée du journal.
   */
  writingStats(scopeId: string | null, days: number): Promise<WritingStats>;
  /** Interrompt un aperçu ou un export de livre (erreur `cancelled`). */
  bookCancel(opId: string): Promise<void>;
  /**
   * Recherche plein texte (#5) : pages qui contiennent tous les mots (sans accents ni casse, le
   * dernier en début de mot), les plus pertinentes d'abord, avec le meilleur passage de chacune.
   */
  searchPages(query: string, limit?: number, spaceId?: string | null): Promise<SearchHit[]>;
  /**
   * Tableau de bord (C6.1) : résultat de la requête de chaque widget donné (ceux affichés, même
   * pas encore enregistrés) : nombre de lignes retenues et total de la base, ou code d'erreur.
   * Calculé par le cœur, les lignes de chaque base lues une seule fois ; les widgets sans requête
   * n'y figurent pas. `today` : jour de référence des dates relatives.
   */
  dashboardRun(
    widgets: { id: string; query?: unknown }[],
    today?: string | null,
  ): Promise<WidgetResult[]>;
  /*
   * Historique des versions (V1.1, ADR 0018) : instantanés complets rangés par le cœur, morceaux
   * partagés d'une version à l'autre. Une entrée du journal : liste lisible, contenu ouvert
   * seulement journal déverrouillé (`journalLocked`).
   */
  /** Versions d'une page, la plus récente d'abord, sans leur contenu. */
  listVersions(pageId: string): Promise<VersionSummary[]>;
  /** Une version complète, contenu réassemblé. */
  getVersion(id: string): Promise<PageVersion>;
  /**
   * Enregistre l'état actuel d'une page ; rend la dernière version si rien n'a changé. Un nom
   * l'épingle.
   */
  createVersion(
    pageId: string,
    options?: { origin?: VersionOrigin; label?: string | null },
  ): Promise<VersionSummary>;
  /** Nomme une version (et l'épingle) ; `null` retire son nom. */
  labelVersion(id: string, label: string | null): Promise<VersionSummary>;
  /** Supprime une version (ses morceaux qu'aucune autre n'utilise partent avec elle). */
  deleteVersion(id: string): Promise<void>;
  /**
   * Place prise par les versions, réglage de conservation (`versions.retention`, par
   * `setSetting`) et dernière fois que le budget a obligé à en retirer (V1.2).
   */
  versionsUsage(): Promise<VersionsUsage>;
  /**
   * Restaure une version (V1.4) : l'état courant est gardé d'abord (`before-restore`), puis la
   * version est écrite comme une modification ordinaire. Rend la page restaurée.
   */
  restoreVersion(id: string): Promise<Page>;
  /** Nouvelle page avec le contenu de la version, juste après l'originale. */
  restoreVersionAsCopy(id: string, title?: string | null): Promise<Page>;
  /**
   * État Yjs d'un document (#101) : mises à jour en base64, à appliquer dans l'ordre. Un document
   * qui n'en a pas encore est amorcé par le moteur depuis son contenu (liste vide : l'éditeur
   * l'amorce lui-même). `awaiting` : page reçue d'un appareil qui l'édite en Yjs avant son
   * journal, en lecture seule jusqu'à son arrivée.
   */
  getDocState(id: string): Promise<DocState>;
  /**
   * Vrai si la page, ou l'une des pages de son carnet, est reçue d'un autre appareil avant son
   * journal Yjs (#646) : elle se lit, et ne s'écrit qu'à son arrivée (refus `awaitingJournal`).
   * Les éditeurs de carnet et de diagramme la montrent alors en lecture seule.
   */
  awaitsJournal(id: string): Promise<boolean>;
  /**
   * Copie modifiable d'une page qui attend son journal (#649) : page sœur neuve juste après
   * elle, avec le contenu présent ici (`title` : son titre, celui de l'original sans lui).
   * L'original continue d'attendre. Pour un carnet, `missingPages` : pages que son ordre cite et
   * qui ne sont pas ici. Refusée (`notAwaitingJournal`) pour une page qui n'attend pas.
   */
  copyAwaitingPage(id: string, title?: string | null): Promise<AwaitingCopy>;
  /** Modification de l'éditeur : mise à jour Yjs (base64) et JSON du document, qui devient le contenu. */
  /** Rend le résumé : l'éditeur a déjà le contenu. */
  saveDoc(id: string, update: string, content: unknown): Promise<PageSummary>;
  /**
   * Modification d'un éditeur dont la page a été réécrite hors de lui (« Alléger les pages ») : sa
   * mise à jour Yjs est fusionnée avec ce qui a changé, et le contenu de la page est relu de
   * l'état Yjs. Le JSON de cet éditeur, resté à l'état d'avant, n'est jamais envoyé.
   */
  mergeDocUpdate(id: string, update: string): Promise<PageSummary>;
  /**
   * Poids du contenu d'une page (ADR 0020 §5) : `heavy` au-delà de 2 Mo, `lightenable` si elle
   * porte des images que l'allègement peut sortir. C'est le cœur qui le dit : jamais une entrée
   * du journal.
   */
  pageWeight(id: string): Promise<PageWeight>;
  /**
   * Ce que « Alléger les pages » a devant elle : les pages données, ou (`null`) toutes celles qui
   * portent encore des images dans leur contenu, hors entrées du journal ; le poids de leur
   * contenu, ce que pèseront au plus leurs versions d'avant ; et la place qui reste dans le budget
   * des versions. Sans `ids`, un parcours de la base : à n'appeler que par l'action.
   */
  lightenPlan(ids?: string[] | null): Promise<LightenPlan>;
  /**
   * Allège une page (ADR 0020 §4) : ses images `data:` deviennent des pièces jointes, en une
   * transaction, après une version « avant une conversion ». Un échec laisse la page comme elle
   * était. `evicted` : versions d'avant retirées aussitôt pour tenir le budget des versions
   * (ADR 0018 §3). À appeler par `lightenPages` (`features/lighten`), qui gèle l'éditeur de la page.
   */
  lightenPage(id: string): Promise<LightenedPage>;
  /**
   * Contenu riche d'une ligne de base (#163) : document ProseMirror, `null` s'il n'y en a pas. Il
   * ne voyage pas avec la base (seul un aperçu, `preview`), il se lit à l'ouverture de la fiche.
   */
  getRowContent(pageId: string, rowId: string): Promise<unknown>;
  /** Enregistre le contenu d'une ligne (`null` : l'efface) ; renvoie l'aperçu de sa carte. */
  setRowContent(pageId: string, rowId: string, content: unknown): Promise<RowPreview | null>;
  /** Contenu de chaque ligne qui en a, par identifiant (exports). */
  getRowContents(pageId: string): Promise<Record<string, unknown>>;
  /**
   * Déplace une image entre le contenu d'une ligne et sa couverture, en une transaction du cœur
   * (`crates/inkoi-core/src/row_image.rs`) : rend la ligne, son contenu et son aperçu tels
   * qu'écrits. Refusé sans rien écrire (`rowImageChanged`) si la couverture n'est plus celle
   * attendue ou si l'image à retirer n'est plus là, et (`rowImageLost`) si une image disparaissait.
   */
  moveRowImage(pageId: string, rowId: string, request: RowImageMove): Promise<RowImageMoved>;
  /**
   * Déplace une image entre le contenu d'une page ordinaire (un document) et sa couverture
   * (`crates/inkoi-core/src/page_image.rs`) : l'état Yjs du document, le contenu de la page et sa
   * couverture sont écrits dans une transaction du cœur. Rend la couverture écrite. Mêmes refus
   * que pour une ligne (`rowImageChanged`, `rowImageLost`) ; `readOnlyContent` si la page n'est
   * pas un document modifiable ici. Une image intégrée (`data:`) sort d'abord en pièce jointe,
   * dans la même opération (`imageNotAttachable` si elle ne le peut pas), sauf dans une entrée du
   * journal. L'éditeur ouvert ne suit pas de lui-même : la page est à recharger.
   */
  movePageImage(id: string, request: PageImageMove): Promise<PageImageMoved>;
  /**
   * Tracés des pages d'un carnet (#2), lus à leur affichage : la page ouverte (`getPage`) n'a que
   * ceux de sa première page. Identifiant de page → tracés ; les inconnus sont omis.
   */
  getNotebookPages(pageId: string, ids: string[]): Promise<Record<string, InkStroke[]>>;
  /**
   * Objets des régions d'un tableau blanc (ADR 0023 §3), lus quand elles approchent de l'écran :
   * la page ouverte (`getPage`) n'a que l'enveloppe (fond, cadres, connecteurs) et, dans
   * `regions`, le nombre d'objets et les bornes de chaque région. Une région sans objet est omise.
   */
  getWhiteboardRegions(pageId: string, regions: RegionKey[]): Promise<WhiteboardRegion[]>;
  /**
   * Écrit des objets dans un tableau blanc : ajoutés ou changés (entiers), retirés, replacés dans
   * l'empilement. Le cœur range chaque objet dans sa région, calcule les clés `z`, ne réécrit que
   * les régions touchées et tient leurs bornes ; il rend où chaque objet est rangé. Refusé sans
   * rien écrire : un objet au-delà des bornes du plan (`whiteboardOutOfBounds`, sujet
   * `<tableau>/<objet>`), un objet sans identifiant (`invalidContent`), un tableau d'une version
   * plus récente ou en attente de son journal (`readOnlyContent`).
   */
  writeWhiteboard(pageId: string, write: Partial<WhiteboardWrite>): Promise<WhiteboardWritten>;
  /**
   * Crée un tableau blanc juste après la page `pageId` (même parent, même espace), avec son
   * contenu, en une fois (ADR 0023 §5, lot W1.6) : la copie que « Convertir en tableau blanc »
   * tire d'un diagramme en mode `board`. `board.content` est un tableau entier, `items` du fond
   * vers le devant : le cœur écrit les clés `z` dans cet ordre. Le tableau est créé ici : il
   * s'écrit aussitôt et n'attend aucun journal. La page `pageId` n'est pas touchée. Rend la page
   * légère du tableau. Refusé sans rien créer : un contenu qui n'est pas un tableau entier, un
   * objet sans identifiant ou nommé deux fois (`invalidContent`), un schéma plus récent
   * (`readOnlyContent`), une page absente ou à la corbeille (`pageNotFound`). Un objet au-delà
   * des bornes du plan est gardé où il est.
   */
  createWhiteboardBeside(pageId: string, board: NewWhiteboard): Promise<Page>;

  /* Métadonnées de page (épinglée, étiquettes, apparence) */
  getPageMeta(id: string): Promise<PageMeta>;
  /** Métadonnées de toutes les pages qui en ont. */
  listPageMeta(): Promise<PageMeta[]>;
  updatePageMeta(id: string, patch: PageMetaPatch): Promise<PageMeta>;
  /**
   * Renomme une étiquette sur toutes les pages qui la portent, sans tenir compte de la casse
   * (`to` : `null` la retire), en une transaction. Une entrée du journal fermée n'est pas
   * touchée. Rend les métadonnées modifiées.
   */
  renameTag(from: string, to: string | null): Promise<PageMeta[]>;

  /* Journal verrouillable (#111, ADR 0012) : la clé reste dans le moteur. */
  journalStatus(): Promise<JournalStatus>;
  /** Active le verrouillage ; renvoie la clé de secours (24 mots), à montrer une seule fois. */
  journalEnable(passphrase: string, language: string): Promise<string>;
  journalUnlock(passphrase: string): Promise<JournalStatus>;
  journalUnlockRecovery(words: string): Promise<JournalStatus>;
  journalLock(): Promise<JournalStatus>;
  journalChangePassphrase(passphrase: string): Promise<void>;
  /** Retire le verrouillage : les entrées redeviennent lisibles en clair. */
  journalDisable(): Promise<JournalStatus>;

  /* Corbeille */
  /** Du plus récent au plus ancien ; les entrées plus vieilles que le délai choisi partent d'abord. */
  listTrash(): Promise<TrashEntry[]>;
  /**
   * Restaure la page et ses sous-pages ; renvoie son identifiant. Revenue à la racine, la branche
   * retrouve son espace, ou `fallbackSpaceId` (l'espace courant) s'il n'existe plus (E1.3).
   */
  restoreFromTrash(id: string, fallbackSpaceId?: string | null): Promise<string>;
  deleteFromTrash(id: string): Promise<void>;
  /** Renvoie le nombre d'entrées supprimées. */
  emptyTrash(): Promise<number>;

  /* Réglages de l'interface (liste fermée côté Rust : `settings_access.rs`) */
  getSetting<T>(key: string): Promise<T | null>;
  setSetting<T>(key: string, value: T): Promise<void>;
  /**
   * Change « Mes images » (`decor.library`) par une opération que le cœur applique à la
   * bibliothèque du moment (#665) : rend la bibliothèque à jour et le nombre d'images ajoutées.
   */
  decorLibraryChange(change: LibraryChange): Promise<LibraryChanged>;

  /* Fichiers */
  /**
   * Enregistre un fichier exporté : boîte de dialogue native dans l'application,
   * téléchargement dans le navigateur. Renvoie `false` si l'utilisateur annule.
   */
  saveFile(fileName: string, data: Blob): Promise<boolean>;
  /**
   * Pièces jointes (PDF, audio, vidéo…) : gardées hors des pages pour ne pas les alourdir.
   * Renvoie l'identifiant à enregistrer dans le document.
   */
  saveAttachment(data: Blob, name: string): Promise<string>;

  /* Notes vocales (#321) : écrites au fil de l'eau, retrouvées après une interruption. */
  recordingStart(request: { mime: string; pageId: string | null }): Promise<Recording>;
  /** Ajoute un morceau ; renvoie la taille déjà écrite. */
  recordingAppend(id: string, chunk: Blob): Promise<number>;
  /** Termine : le son devient une pièce jointe nommée `name` (extension ajoutée). */
  recordingFinish(id: string, name: string): Promise<FinishedRecording>;
  /** Enregistrements interrompus (fermeture, plantage). */
  recordingsPending(): Promise<Recording[]>;
  recordingDiscard(id: string): Promise<void>;

  /* Transcription sur l'appareil (#322) : rien n'est envoyé, seul le modèle est téléchargé. */
  transcribeModels(): Promise<TranscribeModel[]>;
  /** Télécharge puis vérifie un modèle ; annulable par `transcribeCancel(opId)`. */
  transcribeDownload(
    opId: string,
    model: TranscribeModel['id'],
    onProgress: (progress: TranscribeProgress) => void,
  ): Promise<void>;
  transcribeRemove(model: TranscribeModel['id']): Promise<void>;
  /** Transcrit un son déjà décodé (PCM 16 kHz mono) ; annulable par `transcribeCancel(opId)`. */
  transcribeRun(
    request: {
      opId: string;
      model: TranscribeModel['id'];
      language: TranscribeLanguage;
      pcm: Float32Array;
    },
    onProgress: (progress: TranscribeProgress) => void,
  ): Promise<Transcript>;
  transcribeCancel(opId: string): Promise<void>;
  /** Adresse lisible par `<video>`, `<audio>`, `<iframe>`… */
  attachmentUrl(id: string): Promise<string>;
  /** Ouvre la pièce jointe avec l'application du système (app) ou dans un onglet (web). */
  openAttachment(id: string, name: string): Promise<void>;

  /* Toutes mes données (archive ZIP, `inkoi_core::archive`) */
  /**
   * Exporte toutes les pages, les réglages (sans secret) et les pièces jointes : le cœur ouvre
   * « Enregistrer sous » et écrit l'archive. `null` si l'utilisateur annule.
   */
  dataExport(fileName: string): Promise<ArchiveManifest | null>;
  /**
   * Importe une archive choisie par l'utilisateur, sans rien écraser : les pages arrivent dans le
   * dossier `folderTitle`, un par espace de l'archive ; une archive d'avant les espaces va dans
   * `spaceId` (E1.3). `null` si l'utilisateur annule.
   */
  dataImport(folderTitle: string, spaceId?: string | null): Promise<ImportReport | null>;
  /**
   * Importe un export Notion « Markdown & CSV » (ZIP) choisi par l'utilisateur, avec la même
   * règle : rien n'est écrasé, les pages arrivent dans le dossier `folderTitle`, et le rapport
   * dit ce qui n'a pas pu être converti tel quel. `null` si l'utilisateur annule.
   */
  dataImportNotion(folderTitle: string): Promise<NotionReport | null>;
  /**
   * Importe un export Craft en Markdown (ZIP d'un dossier ou d'un document, ou `.md` seul), avec
   * la même règle et le même rapport que Notion (#300). `null` si l'utilisateur annule.
   * `reimport` : les pages déjà importées sont mises à jour, version d'avant gardée (`update` :
   * celles qui n'ont pas été modifiées dans Inkoi ; `replace` : les autres aussi).
   */
  dataImportCraft(
    folderTitle: string,
    options?: { reimport?: Reimport },
  ): Promise<NotionReport | null>;
  /**
   * Sauvegarde GoodNotes (#559), premier temps : choisit le ZIP dans la boîte de dialogue et en lit
   * l'aperçu (carnets, dossiers, taille), sans rien importer. Rend un jeton à usage unique, à
   * donner à `goodnotesImport` : l'interface ne voit jamais le chemin. `null` si l'utilisateur
   * annule.
   */
  goodnotesChoose(): Promise<GoodnotesBackup | null>;
  /**
   * Importe la sauvegarde du jeton : dossiers, carnets et fonds de page, un carnet à la fois, hors
   * du fil de l'interface ; `onProgress` pendant la lecture de chaque carnet. Rien n'est écrasé :
   * un dossier daté, un carnet déjà importé laissé tel quel (ou mis à jour avec `reimport`). Le
   * bilan revient même interrompu (`goodnotesCancel`, `cancelled`) : ce qui est arrivé est
   * complet, le reste est listé.
   */
  goodnotesImport(
    request: GoodnotesImportRequest,
    onProgress: (progress: GoodnotesProgress) => void,
  ): Promise<GoodnotesReport>;
  /** Interrompt l'import `opId` entre deux pages : le carnet en cours ne s'écrit pas. */
  goodnotesCancel(opId: string): Promise<void>;
  /**
   * Importe des notes Markdown ou texte (fichiers, ZIP ou dossier) ou un coffre Obsidian (dossier
   * ou ZIP : liens `[[…]]`, en-tête YAML retiré), avec la même règle et le même rapport.
   * `folder` : choisir un dossier. `null` si l'utilisateur annule.
   */
  dataImportMarkdown(
    folderTitle: string,
    options: { obsidian: boolean; folder: boolean },
  ): Promise<NotionReport | null>;
  /**
   * Importe des exports Evernote (`.enex`, un fichier par carnet ; un dossier par carnet s'il y en
   * a plusieurs), avec la même règle et le même rapport ; étiquettes et dates des notes reprises.
   * `null` si l'utilisateur annule.
   */
  dataImportEvernote(folderTitle: string): Promise<NotionReport | null>;
  /**
   * Importe les notes Google Keep d'un export Takeout (ZIP, ou dossier décompressé si `folder`) :
   * texte, listes à cocher, images, notes vocales, liens, étiquettes, épingles ; les notes
   * archivées vont dans un sous-dossier `archiveTitle`, celles de la corbeille sont ignorées.
   * `null` si l'utilisateur annule.
   */
  /**
   * Importe des documents Google Docs ou Word (`.docx`, ou ZIP Takeout de Drive, dossiers
   * gardés) : un document par fichier, styles de titre en titres. `null` si l'utilisateur annule.
   */
  dataImportDocs(folderTitle: string): Promise<NotionReport | null>;
  /**
   * Place sur le disque (M2.1) : fichier de la base et son journal d'écriture, dont les versions,
   * et dossier des pièces jointes. Aucune page n'est lue.
   */
  storageUsage(): Promise<StorageUsage>;
  /**
   * Compacte la base (`VACUUM`, M2.1), hors du fil de l'interface : rend sa taille avant et
   * après. Refusé sans rien écrire pendant une synchronisation ou une longue écriture
   * (`databaseBusy`), si la place libre manque (`diskSpace`) ou si la base est abîmée
   * (`databaseDamaged`). Une erreur en cours de route laisse la base comme elle était.
   */
  compactDatabase(): Promise<Compaction>;
  /**
   * Toutes les pièces jointes, avec ce qui cite chacune (M2.2) : calculé par le cœur à la
   * demande, toute la base lue hors du fil de l'interface (versions et corbeille comptées à
   * part). Une entrée scellée du journal n'est lue que si le journal est ouvert ; sinon, ce que
   * rien d'autre ne cite est « inconnu », jamais orphelin. Lecture seule.
   */
  attachmentInventory(): Promise<AttachmentInventory>;
  /**
   * Met de côté celles de ces pièces jointes qui sont orphelines (M2.3, ADR 0020) : le cœur
   * recalcule l'inventaire et refuse ce qui ne l'est plus (`refused`). Le fichier ne bouge pas ; il
   * est retiré au bout de `asideDays` jours s'il est encore orphelin.
   */
  setAttachmentsAside(ids: string[]): Promise<AsideReport>;
  /** Annule la mise de côté de ces pièces jointes (« Remettre ») ; rend leur nombre. */
  restoreAttachments(ids: string[]): Promise<number>;
  dataImportKeep(
    folderTitle: string,
    options: { archiveTitle: string; folder: boolean },
  ): Promise<NotionReport | null>;
  /**
   * Manuscrit Word (L1.11) : choisit un `.docx` et rend l'aperçu de son découpage (titres
   * repérés, rôle proposé) ; `null` si l'utilisateur annule. Rien n'est écrit avant
   * `manuscriptImport`.
   */
  manuscriptOpen(): Promise<{ id: string; outline: ManuscriptOutline } | null>;
  /** Crée le livre selon le plan validé, en une transaction. */
  manuscriptImport(id: string, plan: ManuscriptPlan): Promise<ManuscriptImported>;
  /** Oublie le manuscrit lu (fenêtre fermée sans importer). */
  manuscriptDiscard(id: string): Promise<void>;

  /* IA (désactivée tant qu'aucun fournisseur n'est choisi) */
  /**
   * Demande au fournisseur des réglages ; `onText` reçoit le texte au fil de l'eau. `opId`
   * identifie la demande pour `aiCancel`, qui l'interrompt en gardant le début.
   */
  aiComplete(
    request: AiRequest & { opId: string },
    onText: (chunk: string) => void,
  ): Promise<AiText>;
  aiCancel(opId: string): Promise<void>;
  /* Outils de l'IA (C4b.1) : actions des connecteurs activés */
  /** Outils proposables et si le fournisseur réglé sait les appeler. */
  aiTools(): Promise<AiTools>;
  /**
   * Un tour de conversation (texte en flux par `onText`) ; les appels d'outils reviennent dans
   * la réponse, rien n'est exécuté. Annulable par `aiCancel(opId)`.
   */
  aiConverse(
    request: AiConverseRequest & { opId: string },
    onText: (chunk: string) => void,
  ): Promise<Reply>;
  /**
   * Exécute un appel d'outil selon la décision de l'utilisateur : une écriture sans
   * `confirmed` est bloquée (`aiToolNotConfirmed`). Chaque appel est journalisé.
   */
  aiToolRun(name: string, input: unknown, decision: ToolDecision): Promise<AiToolResult>;
  aiToolLog(): Promise<ToolLogEntry[]>;
  aiToolLogClear(): Promise<void>;
  /**
   * Serveur MCP d'Inkoi (C4b.3) : réglages (`mcp.json`, à côté de la base), commande à donner
   * aux assistants externes et outils, tous en lecture seule. Désactivé par défaut.
   */
  mcpServerInfo(): Promise<McpServerInfo>;
  /** Active ou coupe le serveur ; `spaces` vide expose tous les espaces. */
  mcpServerSet(enabled: boolean, spaces: string[]): Promise<McpServerInfo>;
  /**
   * Transcrit une note vocale (pièce jointe) chez le fournisseur des réglages (#322) : le son, et
   * lui seul, est envoyé. Annulable par `aiCancel(opId)` (erreur `cancelled`).
   */
  aiTranscribe(request: {
    opId: string;
    attachment: string;
    language: TranscribeLanguage;
    /** Modèle de transcription (serveur local ou compatible) ; vide : `whisper-1`. */
    model?: string;
  }): Promise<Transcript>;

  /* Blocs de commande (#318) : rien ne part sans un appui de l'utilisateur sur le bouton du bloc. */
  /** Dossier de travail du bloc sur cet appareil (`null` s'il n'a pas été choisi). */
  shellDir(blockId: string): Promise<string | null>;
  /** Choix du dossier de travail par le sélecteur du système ; `null` si l'utilisateur annule. */
  shellPickDir(blockId: string): Promise<string | null>;
  /**
   * Lance la commande du bloc dans son dossier et attend sa fin ; la sortie arrive au fil de
   * l'eau par `onOutput`. Refusé si le réglage est désactivé ou le dossier absent.
   */
  shellRun(request: ShellRunRequest, onOutput: (chunk: ShellChunk) => void): Promise<ShellResult>;
  /** Arrête l'exécution `runId` (et les processus qu'elle a lancés). */
  shellStop(runId: string): Promise<void>;
  /** Clés présentes au trousseau, par fournisseur. */
  aiStatus(): Promise<AiStatus>;
  /** Vérifie une clé (celle saisie, sinon celle du trousseau). */
  aiCheck(provider: AiService, key?: string): Promise<void>;
  /** Modèles d'un serveur local ou d'un point d'accès compatible (sert aussi de test). */
  aiLocalModels(endpoint: string, provider?: AiService, key?: string): Promise<string[]>;
  aiCopilotStatus(): Promise<CopilotStatus>;
  /**
   * Connecte GitHub Copilot CLI au compte GitHub : `onCode` reçoit le code à saisir et la page
   * où le saisir ; la promesse se résout une fois la connexion faite.
   */
  aiCopilotLogin(onCode: (device: { code: string; url: string }) => void): Promise<void>;
  aiCopilotLoginCancel(): Promise<void>;

  /* Connecteurs (application seulement) */
  listConnectors(): Promise<ConnectorInfo[]>;
  setConnectorEnabled(id: string, enabled: boolean): Promise<void>;
  /** Réglages d'un connecteur, secrets masqués (`null` s'il n'en a pas). */
  getConnectorConfig<T>(id: string): Promise<T | null>;
  /** Enregistre des réglages ; renvoie leur version masquée. */
  setConnectorConfig<T>(id: string, config: T): Promise<T | null>;
  invokeConnector<T>(id: string, action: string, input: unknown): Promise<T>;
  /**
   * GitHub hors ligne (C3.2) : lecture gardée pour la consultation sans réseau (relue du cache
   * quand le réseau manque, avec sa date).
   */
  githubRead<T>(action: string, input: unknown): Promise<GitHubRead<T>>;
  /**
   * Écriture GitHub ; sans réseau, mise en attente (`queued`). `base` : valeurs que
   * l'utilisateur avait sous les yeux (modifier une issue), pour la règle de conflit du rejeu.
   */
  githubWrite<T>(action: string, input: unknown, base?: unknown): Promise<GitHubWrite<T>>;
  /** Modifications en attente, en conflit ou en échec, dans l'ordre où elles ont été faites. */
  githubOutbox(): Promise<OutboxItem[]>;
  /** Rejoue les modifications en attente (retour du réseau, ou à la demande). */
  githubOutboxFlush(): Promise<FlushReport>;
  githubOutboxResolve(id: number, choice: OutboxChoice): Promise<void>;
  /**
   * Importe des pages et des bases Notion (connecteur `notion`) et leurs sous-pages : lecture au
   * débit permis par Notion, `onProgress` après chaque page, puis écriture en une transaction
   * (rien n'est écrasé, sauf les pages de `update`, confirmées par l'utilisateur).
   */
  notionImport(
    request: NotionImportRequest,
    onProgress: (progress: NotionProgress) => void,
  ): Promise<NotionReport>;
  /** Interrompt l'import `opId` : rien n'est écrit. */
  notionCancel(opId: string): Promise<void>;
  /**
   * Importe des documents d'un espace Craft par l'API Craft Connect (connecteur `craft`, #326) :
   * lecture au débit permis par Craft, `onProgress` après chaque document, puis conversion et
   * écriture en une transaction. Interrompu (`craftCancel`) ou en échec : rien n'est écrit.
   * `request.reimport` : les pages déjà importées sont mises à jour, version d'avant gardée.
   */
  craftImport(
    request: CraftImportRequest,
    onProgress: (progress: CraftProgress) => void,
  ): Promise<NotionReport>;
  craftCancel(opId: string): Promise<void>;
  /**
   * Importe des sections OneNote (connecteur `onenote`, #299) : lecture par Microsoft Graph,
   * `onProgress` après chaque page, puis écriture en une transaction (rien n'est écrasé).
   */
  onenoteImport(
    request: OneNoteImportRequest,
    onProgress: (progress: OneNoteProgress) => void,
  ): Promise<NotionReport>;
  /** Interrompt l'import OneNote `opId` : rien n'est écrit. */
  onenoteCancel(opId: string): Promise<void>;

  /* Tâches et rappels (#98) */
  /** Toutes les tâches datées (bases et documents), lues dans l'index du cœur. */
  listTasks(): Promise<TaskItem[]>;
  /** Textes des rappels envoyés par le cœur et du menu de l'icône, dans la langue choisie. */
  configureReminders(texts: ReminderTexts): Promise<void>;
  /**
   * Rappels envoyés par le cœur (application) : la notification du système est déjà partie,
   * l'interface ajoute un toast. Renvoie de quoi arrêter d'écouter. Démo : aucun (les rappels
   * y sont calculés par l'interface).
   */
  onReminder(handler: (notice: ReminderNotice) => void): () => void;
  /** Zone de notification et lancement avec la session ; `null` hors de l'application. */
  backgroundSettings(): Promise<BackgroundSettings | null>;
  setBackgroundSettings(patch: Partial<BackgroundSettings>): Promise<BackgroundSettings>;

  /* Note rapide (#298) : fenêtre à part dans l'application, fenêtre simulée dans la démo */
  /** Ouvre la note rapide (fenêtre principale : palette, raccourci). */
  quickNoteShow(): Promise<void>;
  /** Cache la note rapide, son brouillon gardé (depuis la note elle-même). */
  quickNoteHide(): Promise<void>;
  /** Prévient la fenêtre principale qu'une note vient d'être enregistrée. */
  quickNoteSaved(pageId: string): Promise<void>;
  /** Notes enregistrées depuis la note rapide (fenêtre principale). */
  onQuickNoteSaved(handler: (pageId: string) => void): () => void;
  /**
   * Avant de quitter (`src-tauri/src/quit.rs`) : le cœur retient la sortie, `handler` envoie ce
   * qui attendait et attend ses écritures, puis le cœur quitte (au plus quelques secondes après,
   * même sans réponse). Renvoie de quoi arrêter d'écouter. Démo : jamais appelé, un onglet de
   * navigateur se ferme sans prévenir ; ce qui attend s'y perd (seule la taille d'un widget de
   * l'accueil est encore écrite sur `pagehide`, `beforeunload` et `visibilitychange`).
   */
  onBeforeQuit(handler: () => Promise<void>): () => void;

  /* Liens et système */
  linkPreview(url: string): Promise<LinkPreview>;
  /**
   * Recette d'une page web (D7.7), lue par le cœur dans son JSON-LD schema.org ; refusée si le
   * réglage `recipes.webImport` ne le permet pas, ou si la page n'a pas de recette structurée.
   */
  recipesFetch(url: string): Promise<WebRecipe>;
  /** Télécharge la photo d'une recette en pièce jointe ; renvoie de quoi l'afficher (couverture). */
  recipesSavePhoto(url: string): Promise<string>;
  /**
   * Livre de recettes en PDF (D7.8) : fiches préparées par l'interface, composées par le cœur
   * (gabarit du livre, allure « recettes ») hors du fil de l'interface.
   */
  recipeBookPdf(request: RecipeBookRequest): Promise<Blob>;
  /** Ouvre un lien dans le navigateur du système (app) ou un nouvel onglet (web). */
  openUrl(url: string): Promise<void>;
  /** Notification du système (centre de notifications de l'OS ou du navigateur). */
  notify(title: string, body: string): Promise<void>;

  /**
   * État du trousseau de la session (application seulement), pour prévenir au lancement : une
   * lecture refusée ou en échec, ou l'élément des secrets illisible copié en quarantaine (son nom,
   * jamais un secret).
   */
  secretsStatus(): Promise<SecretsStatus>;

  /* Synchronisation (simulée en démonstration) */
  syncStatus(): Promise<SyncStatus>;
  /** Choix du dossier par la boîte de dialogue native, ouverte par le cœur (`null` si annulé). */
  syncChooseFolder(): Promise<FolderInfo | null>;
  /** Relit le dossier déjà choisi (en-tête arrivé entre-temps, #171). */
  syncInspectFolder(token: string): Promise<FolderInfo>;
  /** Copies en conflit et autres fichiers étrangers du coffre relié (#171). */
  syncCheckFolder(): Promise<ForeignFiles>;
  syncConnect(request: ConnectRequest): Promise<SyncStatus>;
  syncUnlock(passphrase: string, remember: boolean): Promise<SyncStatus>;
  syncNow(): Promise<SyncReport>;
  syncConfigure(settings: { deviceName?: string; auto?: boolean }): Promise<SyncStatus>;
  syncDisconnect(): Promise<SyncStatus>;
  /**
   * Déplacer ou copier le coffre (M2.5) : choix de la destination par la boîte de dialogue native,
   * ouverte par le cœur (`null` si annulé). Aucun chemin ne vient de l'interface.
   */
  syncChooseDestination(): Promise<DestinationInfo | null>;
  /** Relit la destination déjà choisie (copie arrivée entre-temps). */
  syncInspectDestination(token: string): Promise<DestinationInfo>;
  /**
   * Déplace le coffre, relie l'appareil à un dossier qui le contient déjà, ou en fait une copie.
   * Refusé pendant un passage de synchronisation ; annulable (`syncRelocateCancel`).
   * `onChanged` reçoit les pages modifiées en lisant le journal de l'ancien dossier (changer de
   * dossier), dès qu'elles sont enregistrées, même si l'opération échoue ensuite.
   */
  syncRelocate(
    request: RelocateRequest,
    onProgress: (progress: RelocateProgress) => void,
    onChanged: (pages: string[]) => void,
  ): Promise<RelocateResult>;
  syncRelocateCancel(opId: string): Promise<void>;
  /** Ancien dossier du coffre : le retirer s'il est couvert par le nouveau, ou le garder. */
  syncOldFolder(action: 'remove' | 'forget'): Promise<OldFolderResult>;

  /* Mises à jour (#72) */
  /** Cherche une version plus récente dans les releases GitHub (ADR 0024) ; `null` : à jour. */
  checkUpdate(prerelease: boolean): Promise<UpdateInfo | null>;
  /**
   * Télécharge l'installateur de `version` (trouvée par la dernière recherche) et en vérifie
   * l'empreinte et la signature ; `onProgress(reçu, total)`.
   */
  downloadUpdate(
    version: string,
    onProgress: (received: number, total: number) => void,
  ): Promise<void>;
  /** Lance l'installateur vérifié par le moteur (aucun chemin ne vient de l'interface). */
  installUpdate(): Promise<InstallOutcome>;
}

/**
 * Moteur choisi une fois au chargement : le cœur Rust dans l'application, sinon le moteur de
 * démonstration (ADR 0002 : `npm run dev`, captures, démo du site du Bestiaire). Les moteurs sont
 * chargés par `await import` (seul le moteur utile est téléchargé) : ils ne doivent importer
 * statiquement que des types et des modules sans dépendance vers `backend`, sinon les deux
 * modules s'attendent l'un l'autre et l'application reste blanche au démarrage (vérifié par
 * `scripts/check-bundle.mjs` à chaque build).
 */
const engine: Backend = isTauri
  ? (await import('./tauri')).tauriBackend
  : (await import('./demo')).demoBackend;

/**
 * Le moteur, sous la règle « une page se lit après ses écritures » (`readAfterWrite.ts`), ses
 * écritures locales suivies pour quitter sans rien perdre (`writesInFlight.ts`).
 */
export const backend: Backend = trackWrites(readAfterWrite(engine));

/** Bloc image du contenu d'une ligne : sa référence et sa place probable (chemin d'indices). */
export interface PlacedImage {
  value: string;
  path: number[];
  /** Le bloc peut manquer (reprise : déjà retiré). */
  optional?: boolean;
}

/** Déplacement d'une image entre le contenu d'une ligne et sa couverture, décrit par son résultat. */
export interface RowImageMove {
  /**
   * Couvertures acceptées avant le geste, image et allure (`null` : absent) : une autre, posée
   * entre-temps, refuse le geste. Celle d'après y figure pour une reprise.
   */
  expect: { cover?: unknown; coverLook?: unknown }[];
  /** Bloc image qui quitte le contenu. */
  take?: PlacedImage | null;
  /**
   * Bloc image (JSON) qui entre dans le contenu, et sa place. Il n'entre que si le contenu n'a pas
   * plus de `twins` blocs de la même image qui portent déjà tout ce qu'il porte (`twins` : ceux que
   * le contenu avait juste après le geste qu'une annulation défait, tels que le cœur les a comptés
   * et rendus avec lui, `PageImageMoved.twins` / `RowImageMoved.twins` ; zéro par défaut).
   */
  put?: { node: unknown; path: number[]; twins?: number } | null;
  /** Couverture après le geste ; absente, la ligne n'en porte pas la clé. */
  cover?: string | null;
  coverLook?: unknown;
  /**
   * Contenu sur lequel appliquer le geste, à la place de celui enregistré : celui qu'une fiche
   * enregistrait pendant le geste (`null` : vide). Écrit changé, en une écriture.
   */
  over?: { content: unknown } | null;
}

/** Déplacement d'une image entre le contenu d'une page et sa couverture, décrit par son résultat. */
export interface PageImageMove {
  /** Couvertures acceptées avant le geste, telles qu'enregistrées (`null` : aucune). */
  expect: (PageCover | null)[];
  /** Bloc image qui quitte le contenu. */
  take?: PlacedImage | null;
  /**
   * Bloc image (JSON) qui entre dans le contenu, et sa place. Il n'entre que si le contenu n'a pas
   * plus de `twins` blocs de la même image qui portent déjà tout ce qu'il porte (`twins` : ceux que
   * le contenu avait juste après le geste qu'une annulation défait, tels que le cœur les a comptés
   * et rendus avec lui, `PageImageMoved.twins` / `RowImageMoved.twins` ; zéro par défaut).
   */
  put?: { node: unknown; path: number[]; twins?: number } | null;
  /** Couverture après le geste ; absente ou `null` : la page n'en a plus. */
  cover?: PageCover | null;
}

/**
 * Ce que le geste a écrit : la couverture de la page, et la référence du bloc image **réellement
 * entré** dans son contenu (`null` : aucun, même si le geste en demandait un, quand le contenu a
 * déjà un bloc de la même image qui porte tout ce qu'il porterait). Une image intégrée y porte
 * l'identifiant de sa pièce jointe.
 */
export interface PageImageMoved {
  cover: PageCover | null;
  put: string | null;
  /**
   * Blocs du contenu écrit qui portent déjà tout ce que porterait le bloc remis par « Annuler » :
   * l'image de la couverture écrite, avec ce qu'elle garde (`undo_twins` du cœur, calculé dans la
   * transaction). L'annulation le renvoie tel quel (`put.twins`) ; zéro sans image en couverture.
   */
  twins: number;
}

/** Ce que le geste a écrit : la ligne (sans son contenu), son contenu et l'aperçu de sa carte. */
export interface RowImageMoved {
  row: Record<string, unknown>;
  content: unknown;
  preview: RowPreview | null;
  /**
   * Référence du bloc image **réellement entré** dans le contenu, telle qu'écrite (`null` : aucun,
   * même si le geste en demandait un, quand le contenu a déjà un bloc de la même image qui porte
   * tout ce qu'il porterait) : une image intégrée y porte l'identifiant de sa pièce jointe.
   */
  put: string | null;
  /**
   * Blocs du contenu écrit qui portent déjà tout ce que porterait le bloc remis par « Annuler » :
   * l'image de la couverture écrite, avec ce qu'elle garde (`coverLook.image`). L'annulation le
   * renvoie tel quel (`put.twins`) ; zéro sans image en couverture.
   */
  twins: number;
}
