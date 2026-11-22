// Généré depuis `crates/inkoi-core/src/model.rs` par `ts_export.rs` : ne pas modifier.
// Régénérer : INKOI_BLESS=1 cargo test -p inkoi-core ts_export

export type PageKind = "document" | "notebook" | "database" | "spreadsheet" | "folder" | "diagram" | "portfolio";

export type PageSummary = { id: string, parentId: string | null, title: string, icon: string | null, kind: PageKind, position: number, updatedAt: string, };

export type Page = { id: string, parentId: string | null, title: string, icon: string | null, 
/**
 * Image de couverture (dégradé, couleur ou image), JSON opaque pour le cœur.
 */
cover: unknown, kind: PageKind, content: unknown, 
/**
 * Schéma du contenu (`content::current_schema`) ; 1 pour tout contenu d'avant #94.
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

/** Types de page connus de cette version, dans l'ordre du menu « Nouveau ». */
export const PAGE_KINDS: readonly PageKind[] = ["document", "notebook", "database", "spreadsheet", "folder", "diagram", "portfolio"];
