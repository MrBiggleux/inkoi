// Généré depuis `crates/inkoi-core/src/model.rs` par `ts_export.rs` : ne pas modifier.
// Régénérer : INKOI_BLESS=1 cargo test -p inkoi-core ts_export

export type PageKind = "document" | "notebook" | "database" | "spreadsheet" | "folder" | "diagram" | "whiteboard" | "portfolio" | "book" | "project" | "dashboard";

export type PageSummary = { id: string, parentId: string | null, 
/**
 * Espace de la page (E1.3, ADR 0017), sous-pages comprises.
 */
spaceId: string, title: string, icon: string | null, kind: PageKind, position: number, updatedAt: string, };

export type Page = { id: string, parentId: string | null, title: string, icon: string | null, 
/**
 * Image de couverture (dégradé, couleur ou image), JSON opaque pour le cœur.
 */
cover: unknown, kind: PageKind, content: unknown, 
/**
 * Schéma du contenu, posé par le cœur à chaque écriture (`content::schema_after`) ; 1 pour
 * tout contenu d'avant #94.
 */
schema: number, position: number, createdAt: string, updatedAt: string, };

export type NewPage = { parentId: string | null, title: string, icon?: string | null, kind: PageKind, };

export type PagePatch = { title?: string, 
/**
 * `Some(None)` retire l'icône.
 */
icon?: string | null, 
/**
 * `Some(None)` remonte la page à la racine.
 */
parentId?: string | null, 
/**
 * Absent : inchangé. `null` (`Some(Value::Null)`) : page vierge, par exemple pour repartir
 * d'un contenu neuf après une quarantaine.
 */
content?: unknown, position?: number, 
/**
 * `Some(None)` retire la couverture.
 */
cover?: unknown, };

export type PageDescription = { text: string, hidden: boolean, };

export type PageMeta = { pageId: string, pinned: boolean, 
/**
 * Étiquettes sans doublon (casse ignorée), dans l'ordre choisi.
 */
tags: Array<string>, 
/**
 * Apparence propre à la page (papier, police, accent…), JSON opaque pour le cœur.
 */
appearance: unknown, 
/**
 * Description entre le titre et le contenu (#287). Absente des enregistrements qui n'en ont
 * pas : les versions d'avant la lisent sans erreur.
 */
description?: PageDescription, };

export type PageMetaPatch = { pinned?: boolean, tags?: Array<string>, 
/**
 * `Some(None)` retire l'apparence propre.
 */
appearance?: unknown, 
/**
 * `Some(None)` retire la description.
 */
description?: PageDescription | null, };

export type TrashEntry = { pageId: string, 
/**
 * Parent au moment de la suppression ; à la restauration, la racine s'il a disparu.
 */
parentId: string | null, title: string, icon: string | null, kind: PageKind, pages: number, deletedAt: string, };

export type JournalStatus = { 
/**
 * Le verrouillage est activé (une clé existe).
 */
enabled: boolean, 
/**
 * La clé est ouverte dans ce processus.
 */
unlocked: boolean, 
/**
 * Entrées scellées, verrouillées ou non (compte sans rien déchiffrer).
 */
sealed: number, };

export type Space = { id: string, 
/**
 * Vide pour l'espace « Personnel » d'origine tant qu'il n'est pas renommé : l'interface
 * affiche alors le nom traduit.
 */
name: string, icon: string | null, 
/**
 * Nom d'une teinte de la palette (jamais une couleur en dur), lu par l'interface.
 */
color: string | null, position: number, pages: number, createdAt: string, updatedAt: string, };

export type NewSpace = { name: string, icon?: string | null, color?: string | null, };

export type SpacePatch = { name?: string, icon?: string | null, color?: string | null, };

export type BookFormat = { preset: string, width?: number, height?: number, };

export type BookMargins = { inner: number, outer: number, top: number, bottom: number, };

export type BookFonts = { body: string, headings: string, size: number, lineHeight: number, };

export type NoteNumbering = "chapter" | "book";

export type BookContent = { author?: string, subtitle?: string, 
/**
 * Code BCP 47 (`fr`, `en-GB`…), pour la césure et l'EPUB.
 */
language?: string, publisher?: string, isbn?: string, format?: BookFormat, margins?: BookMargins, fonts?: BookFonts, noteNumbering?: NoteNumbering, 
/**
 * Chaque chapitre commence sur une page de droite (impaire).
 */
chaptersOnRecto?: boolean, 
/**
 * En-têtes courants (titre du livre à gauche, du chapitre à droite).
 */
runningHeads?: boolean, 
/**
 * Numéros de page en pied.
 */
pageNumbers?: boolean, 
/**
 * Objectif de mots du livre entier (L1.8).
 */
goalWords?: number, 
/**
 * Objectif de mots écrits par jour (L1.8).
 */
dailyGoal?: number, };

export type BookRole = "cover" | "titlePage" | "dedication" | "introduction" | "toc" | "part" | "chapter" | "appendix" | "index" | "acknowledgements" | "backCover";

export type BookPart = { id: string, title: string, kind: PageKind, role: BookRole, 
/**
 * 0 pour un enfant direct du livre ; une partie (`part`) contient ses chapitres.
 */
depth: number, 
/**
 * Mots du texte indexé de la page (0 pour une page non indexée : carnet, journal fermé).
 */
words: number, };

export type BookOutline = { bookId: string, parts: Array<BookPart>, words: number, };

export type CachedValue = { value: unknown, fetchedAt: string, };

export type OutboxStatus = "pending" | "conflict" | "failed";

export type OutboxItem = { id: number, connector: string, account: string, 
/**
 * Action du connecteur (`update_issue`, `comment_issue`…).
 */
action: string, input: unknown, 
/**
 * Valeurs du serveur que l'utilisateur avait sous les yeux en modifiant : un champ que le
 * serveur a changé depuis est en conflit.
 */
base: unknown, status: OutboxStatus, attempts: number, 
/**
 * Erreur structurée du dernier envoi (`{ code, subject?, detail? }`).
 */
error: unknown, 
/**
 * Valeurs du serveur au moment du conflit.
 */
server: unknown, createdAt: string, updatedAt: string, };

export type SummaryGroup = { key: string, label: string, count: number, 
/**
 * Agrégat du groupe ; absent quand aucune valeur numérique ne s'y trouve (moyenne…).
 */
value?: number, 
/**
 * Groupe « autres » : ceux au-delà de la limite, réunis.
 */
other?: true, };

export type SummaryRow = { id: string, title: string, cells: { [key in string]: string }, };

export type SummaryColumn = { id: string, name: string, kind: string, };

export type WidgetResult = { id: string, count?: number, total?: number, value?: number, groups?: Array<SummaryGroup>, rows?: Array<SummaryRow>, columns?: Array<SummaryColumn>, aggregated?: SummaryColumn, grouped?: SummaryColumn, error?: string, };

export type VersionOrigin = "auto" | "manual" | "before-restore" | "before-ai" | "before-import" | "before-sync" | "before-convert" | "before-repair" | "from-archive";

export type VersionSummary = { id: string, pageId: string, createdAt: string, origin: VersionOrigin, 
/**
 * Nom donné par l'utilisateur ; une version nommée est épinglée.
 */
label: string | null, pinned: boolean, kind: PageKind, 
/**
 * Titre stocké (vide pour une entrée scellée du journal : il est chiffré dans la version).
 */
title: string, icon: string | null, 
/**
 * Taille du contenu de la version, non compressé (octets).
 */
bytes: number, 
/**
 * Entrée du journal : ne s'ouvre que journal déverrouillé.
 */
sealed: boolean, 
/**
 * Nombre de morceaux : blocs de premier niveau (document), lignes (base), pages (carnet) ;
 * 0 pour un contenu gardé entier.
 */
parts: number, };

export type PageVersion = { summary: VersionSummary, page: Page, 
/**
 * Épinglage, étiquettes, apparence et description de la page à ce moment.
 */
meta: PageMeta | null, 
/**
 * Espace de la page à ce moment.
 */
spaceId: string | null, };

export type VersionPolicy = { 
/**
 * Au-delà, plus aucune version automatique (jours ; 0 : toujours gardées).
 */
horizonDays: number, 
/**
 * Place prise au plus par les versions (Mo).
 */
budgetMb: number, };

export type VersionsUsage = { bytes: number, versions: number, policy: VersionPolicy, 
/**
 * Dernière fois que le budget a obligé à retirer des versions (ISO 8601).
 */
budgetReachedAt: string | null, };

export type AwaitingCopy = { 
/**
 * La copie, page neuve juste après l'original. Pour un tableau blanc, sa page légère
 * (enveloppe et résumé des régions), comme la vue l'ouvre.
 */
page: Page, 
/**
 * Carnet : pages que son ordre cite et qui ne sont pas sur cet appareil ; la copie ne les
 * porte pas. Toujours 0 pour un document ou un diagramme, et pour un carnet attendu en entier
 * (son ordre n'est pas connu ici : la copie porte les pages de la version reçue).
 *
 * Toujours 0 pour un tableau blanc : rien, ici, ne cite ses régions. L'ordre d'un carnet est
 * dans son état, qui nomme les pages à venir ; un tableau n'a pas de liste de ses régions,
 * chacune n'existe que par son propre état. Une région dont ni la page reçue ni un journal
 * n'a rien apporté n'est donc pas connue de cet appareil, et aucun compte honnête ne peut
 * en être donné. La copie porte tout ce qui est présent ici.
 */
missingPages: number, };

export type LightenSkip = "journal" | "readOnly";

export type LightenedPage = { id: string, title: string, 
/**
 * Images sorties du contenu.
 */
images: number, 
/**
 * Fichiers créés : deux images identiques n'en font qu'un, un fichier déjà là n'est pas réécrit.
 */
files: number, 
/**
 * Images gardées dans le contenu, faute de savoir lire leur `data:` ou d'en faire une image
 * que tous les appareils affichent (texte de remplacement).
 */
kept: Array<string>, 
/**
 * Images dont le fichier garde ses métadonnées, faute de savoir les retirer sans risque.
 */
metadataKept: Array<string>, 
/**
 * Poids du contenu converti, avant et après, en octets de JSON.
 */
before: number, after: number, 
/**
 * Versions « avant une conversion » retirées juste après, pour tenir le budget des versions
 * (ADR 0018 §3) : celles des pages allégées le plus anciennement, celle-ci comprise si la
 * place manque.
 */
evicted: number, skipped: LightenSkip | null, };

export type LightenPlan = { 
/**
 * Pages à faire.
 */
pages: Array<string>, 
/**
 * Poids de leur contenu, en octets : ce que pèseront au plus leurs versions « avant une
 * conversion » (elles sont compressées, et une base partage ses lignes d'une version à
 * l'autre).
 */
bytes: number, 
/**
 * Place encore libre dans le budget des versions, en octets.
 */
budgetLeft: number, };

export type PageWeight = { 
/**
 * Octets du contenu enregistré.
 */
bytes: number, 
/**
 * Au-delà de [`HEAVY_PAGE_BYTES`] : la page avertit.
 */
heavy: boolean, 
/**
 * La page porte des images que l'allègement peut sortir (jamais une entrée du journal).
 */
lightenable: boolean, };

export type StorageUsage = { 
/**
 * Fichier de la base et son journal d'écriture (`-wal`).
 */
database: number, 
/**
 * Dont les versions des pages (ADR 0018), telles qu'elles sont gardées (compressées).
 */
versions: number, 
/**
 * Dossier des pièces jointes.
 */
attachments: number, 
/**
 * Nombre de fichiers dans ce dossier.
 */
attachmentFiles: number, 
/**
 * Index dérivés dont le rattrapage a échoué à l'ouverture (`pending_catch_ups`) : refaits au
 * lancement suivant. Vide d'ordinaire.
 */
pendingIndexes: Array<string>, };

export type Compaction = { before: number, after: number, 
/**
 * La base est compactée, mais l'ancien fichier n'est pas encore rendu au disque : une
 * lecture en cours le retient, ou le point de contrôle a échoué (`after` compte l'ancien
 * fichier et le journal).
 */
pending: boolean, 
/**
 * La base est compactée, mais son contrôle rapide n'a pas pu se faire (erreur passagère, qui
 * ne dit rien de la base) : ce qui l'en a empêché.
 */
unchecked: string | null, };

export type CitationPlace = "page" | "row" | "settings" | "space" | "version" | "trash" | "quarantine" | "detached" | "draft";

export type Citation = { place: CitationPlace, 
/**
 * La page, celle de la ligne ou de la version, ou la page racine de la branche mise à la
 * corbeille ; aucune pour un réglage, l'espace pour un espace.
 */
pageId: string | null, 
/**
 * La ligne de la base `page_id`.
 */
rowId: string | null, 
/**
 * Titre de la page (ou de la ligne, de l'entrée de corbeille), clé du réglage, nom de
 * l'espace.
 */
title: string, pageKind: PageKind | null, 
/**
 * Entrée scellée du journal, lue parce que sa clé est ouverte.
 */
journal: boolean, };

export type AttachmentStatus = "cited" | "kept" | "unknown" | "recent" | "orphan";

export type AttachmentUse = { id: string, 
/**
 * Nom donné par ce qui le cite (bloc fichier, cellule, texte de remplacement d'une image) ;
 * le fichier n'en a pas d'autre que son identifiant.
 */
name: string | null, size: number, 
/**
 * Date de dernière modification du fichier.
 */
modified: string | null, status: AttachmentStatus, 
/**
 * Citations par une page, une ligne, un réglage ou un espace.
 */
cited: number, 
/**
 * Citations par une version, la corbeille, la quarantaine ou un état Yjs détaché.
 */
kept: number, 
/**
 * Toutes les citations, celles qui comptent d'abord.
 */
citations: Array<Citation>, 
/**
 * Mise de côté (M2.3) : retirée à l'échéance si elle est encore orpheline.
 */
aside: Aside | null, };

export type Unreadable = { 
/**
 * `Page` (contenu scellé indéchiffrable), `Version` (morceau ou version illisible), `Trash`.
 */
place: CitationPlace, pageId: string, title: string, 
/**
 * L'erreur, telle que le cœur la décrit.
 */
reason: string, };

export type AttachmentInventory = { 
/**
 * Les fichiers du dossier, les plus récents d'abord.
 */
files: Array<AttachmentUse>, 
/**
 * Sources scellées du journal qui n'ont pas pu être lues (clé fermée) : entrées, versions
 * d'entrées, branches à la corbeille qui en contiennent (une fois par branche).
 */
unread: number, 
/**
 * Sources abîmées, non lues : elles rendent « inconnu » ce que rien d'autre ne cite.
 */
unreadable: Array<Unreadable>, 
/**
 * Fichiers du dossier qui ne sont pas des pièces jointes (nom qui n'est pas `uuid.ext`,
 * la forme qu'écrivent Inkoi et ses importeurs) : ni listés ni comptés ailleurs.
 */
foreign: number, 
/**
 * [`ORPHAN_AFTER_DAYS`], pour que la vue le dise.
 */
orphanAfterDays: number, 
/**
 * [`ASIDE_DAYS`] : délai entre la mise de côté et le retrait.
 */
asideDays: number, };

export type Aside = { at: string, 
/**
 * Échéance : retirée à partir de cette date si elle est encore orpheline.
 */
until: string, 
/**
 * Mise de côté par un retrait reçu d'un autre appareil, pas par un choix fait ici.
 */
received: boolean, };

export type AsideReport = { 
/**
 * Mises de côté.
 */
ids: Array<string>, 
/**
 * Leur poids : la place rendue à l'échéance.
 */
bytes: number, until: string, 
/**
 * Demandées, mais plus orphelines (citées depuis l'affichage de la vue, absentes…).
 */
refused: Array<string>, };

export type WritingDay = { day: string, words: number, };

export type WritingStats = { today: number, days: Array<WritingDay>, 
/**
 * Jours consécutifs avec des mots écrits, jusqu'à aujourd'hui (ou hier, si rien encore
 * aujourd'hui : la série n'est pas perdue avant la fin de la journée).
 */
streak: number, 
/**
 * Meilleure journée de la période.
 */
best: number, };

export type HeadingSource = "style" | "outline" | "signature" | "format";

export type HeadingRole = "part" | "chapter" | "section" | "text";

export type ManuscriptHeading = { 
/**
 * Index du bloc dans le manuscrit (stable entre l'aperçu et l'import).
 */
index: number, text: string, 
/**
 * Niveau relatif (1 le plus haut), pour l'affichage et les choix groupés.
 */
level: number, source: HeadingSource, 
/**
 * Rôle proposé.
 */
role: HeadingRole, 
/**
 * Mots jusqu'au titre suivant.
 */
words: number, };

export type ManuscriptOutline = { 
/**
 * Titre proposé (propriétés du document, sinon nom du fichier).
 */
title: string, words: number, blocks: number, 
/**
 * Signatures repérées (« date, lieu, auteur »).
 */
signatures: number, headings: Array<ManuscriptHeading>, 
/**
 * Mots avant le premier titre (page de début, si non vide).
 */
prefaceWords: number, };

export type ManuscriptPlan = { 
/**
 * Titre du livre.
 */
title: string, 
/**
 * Rôle de chaque titre (index de bloc) ; un bloc absent garde son rôle de texte.
 */
roles: { [key in number]: HeadingRole }, 
/**
 * Titre de la page du texte qui précède le premier chapitre (« Début »).
 */
prefaceTitle: string, 
/**
 * Dossier où créer le livre (`None` : à la racine).
 */
parentId?: string, };

export type ManuscriptImported = { bookId: string, parts: number, chapters: number, };

export type RegionKey = { rx: number, ry: number, };

export type Bounds = { minX: number, minY: number, maxX: number, maxY: number, };

export type WhiteboardRegionSummary = { rx: number, ry: number, 
/**
 * Nombre d'objets ; 0 : la région vient d'être vidée.
 */
count: number, 
/**
 * Bornes de ce qu'elle contient ; absentes si aucun de ses objets n'a de boîte.
 */
bounds: Bounds | null, };

export type WhiteboardRegion = { rx: number, ry: number, items: unknown[], };

export type WhiteboardPlaceAt = "front" | "back" | "above";

export type WhiteboardPlace = { 
/**
 * L'objet à placer : un de ceux de `items`, ou un objet déjà dans le tableau.
 */
id: string, at: WhiteboardPlaceAt, 
/**
 * Pour `above` : l'objet de référence.
 */
item: string | null, };

export type WhiteboardWrite = { items: unknown[], removed: Array<string>, places: Array<WhiteboardPlace>, 
/**
 * Fond du tableau (`none`, `dots`, `grid`, `lines`) ; absent : inchangé.
 */
background: string | null, };

export type NewWhiteboard = { title: string, icon?: string | null, 
/**
 * Couverture de la page, telle que `pages_update` la reçoit ; absente ou `null` : aucune.
 */
cover?: unknown, 
/**
 * Le tableau, dans sa forme d'échange (`docs/formats/whiteboard.md`) : `items` du fond vers
 * le devant ; le cœur écrit les clés `z` dans cet ordre.
 */
content: unknown, };

export type WhiteboardItemWritten = { id: string, 
/**
 * Clé d'empilement écrite.
 */
z: string, 
/**
 * Région où il est rangé ; absente : dans l'enveloppe (cadre, connecteur).
 */
region: RegionKey | null, };

export type WhiteboardRenamed = { from: string, to: string, region: RegionKey, };

export type WhiteboardEnd = { item: string, 
/**
 * Faux : le bout a disparu (ADR 0023 §3), le connecteur va jusqu'à son dernier point connu.
 */
present: boolean, };

export type WhiteboardWritten = { items: Array<WhiteboardItemWritten>, 
/**
 * Régions réécrites, avec leur nombre d'objets et leurs bornes d'après l'écriture.
 */
regions: Array<WhiteboardRegionSummary>, renamed: Array<WhiteboardRenamed>, 
/**
 * Bouts de connecteur que cette écriture a pu faire disparaître ou revenir : les objets
 * qu'elle écrit ou retire et qu'un connecteur vise, et ceux que visent les connecteurs
 * qu'elle écrit. Les autres bouts du tableau n'ont pas changé d'état.
 */
ends: Array<WhiteboardEnd>, updatedAt: string, };

/** Types de page connus de cette version, dans l'ordre du menu « Nouveau ». */
export const PAGE_KINDS: readonly PageKind[] = ["document", "notebook", "database", "spreadsheet", "folder", "diagram", "whiteboard", "portfolio", "book", "project", "dashboard"];

/** Dernier schéma de contenu que cette version sait lire et écrire, par type de page. */
export const CURRENT_SCHEMAS: Readonly<Record<PageKind, number>> = { document: 2, notebook: 3, database: 2, spreadsheet: 1, folder: 1, diagram: 1, whiteboard: 1, portfolio: 1, book: 1, project: 1, dashboard: 1 };

/** Schéma d'une page neuve, sans contenu, par type de page. */
export const EMPTY_SCHEMAS: Readonly<Record<PageKind, number>> = { document: 1, notebook: 2, database: 1, spreadsheet: 1, folder: 1, diagram: 1, whiteboard: 1, portfolio: 1, book: 1, project: 1, dashboard: 1 };
