/**
 * Format d'une page Portfolio (`docs/formats/portfolio.md`) : collection d'images, vidéos, liens,
 * fichiers et notes, versionnée par `schema`. Les opérations sont des fonctions pures, testées
 * (`ops.ts`). Images, vidéos et fichiers locaux sont des pièces jointes : le contenu n'en garde
 * que la référence, l'export complet et la synchronisation les transportent.
 */

/** Version du format écrite par cette version de Notylus. */
export const PORTFOLIO_SCHEMA = 1;

export type ItemKind = 'image' | 'video' | 'link' | 'file' | 'note';

export const ITEM_KINDS: readonly ItemKind[] = ['image', 'video', 'link', 'file', 'note'];

/** Pièce jointe (`attachments/<id>`), comme le bloc Fichier des documents. */
export interface ItemAttachment {
  id: string;
  name: string;
  mime: string;
  size: number;
}

export interface PortfolioItem {
  id: string;
  /** Type ; un type inconnu (version plus récente) est gardé et affiché comme un lien. */
  kind: ItemKind | (string & {});
  title: string;
  caption?: string;
  tags: string[];
  /** Adresse : page web, vidéo en ligne (YouTube, Vimeo…), image en ligne. */
  url?: string;
  /** Fichier local : image, vidéo, PDF… */
  attachment?: ItemAttachment;
  /** Vignette réduite d'une image locale (pièce jointe), pour une grille légère. */
  thumbnail?: string;
  /** Proportions hauteur / largeur, pour la mosaïque. */
  ratio?: number;
  /** Texte d'une note. */
  text?: string;
  /** Date d'ajout (ISO). */
  addedAt: string;
}

export type PortfolioLayout = 'masonry' | 'grid' | 'list';
export type PortfolioSort = 'manual' | 'recent' | 'title' | 'kind';

export interface PortfolioContent {
  schema: number;
  layout: PortfolioLayout;
  sort: PortfolioSort;
  items: PortfolioItem[];
}

export type PortfolioRead =
  { ok: true; portfolio: PortfolioContent } | { ok: false; reason: 'newer' | 'invalid' };
