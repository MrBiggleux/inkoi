import { sizeCanBeCopied } from '@/features/ink/pageSize';
import type { Page } from '../types';

/*
 * Schéma d'une page après l'écriture d'un contenu, pour le moteur de démonstration seulement.
 * Approximation de la règle du cœur Rust (`content::schema_after`, ADR 0006, ADR 0020 §7 et
 * ADR 0022 §4),
 * tenue par la suite de cas partagée `crates/inkoi-core/tests/fixtures/content_schema_cases.json`.
 * L'interface, elle, ne calcule jamais de schéma : elle lit celui que le moteur lui donne.
 */

/** Schéma d'un document ou d'une base qui cite une image en pièce jointe. */
const ATTACHMENT_IMAGE_SCHEMA = 2;
/** Schéma des carnets de plusieurs pages, rangés page par page. */
const NOTEBOOK_SCHEMA = 2;
/** Schéma d'un carnet dont une page porte sa taille (`size`). */
const SIZED_PAGE_SCHEMA = 3;

type Node = { type?: unknown; attrs?: { attachment?: unknown } | null; content?: unknown };

/** Le document cite-t-il une image en pièce jointe, où qu'elle soit dans l'arbre ? */
function citesAttachmentImage(document: unknown): boolean {
  const pending: unknown[] = [document];
  while (pending.length) {
    const node = pending.pop() as Node | null;
    if (!node || typeof node !== 'object' || Array.isArray(node)) continue;
    const attachment = node.attrs?.attachment;
    if (node.type === 'image' && typeof attachment === 'string' && attachment) return true;
    if (Array.isArray(node.content)) pending.push(...node.content);
  }
  return false;
}

/** Documents que porte le contenu d'une page : le sien, ou celui de chaque ligne d'une base. */
function documents(kind: string, content: unknown): unknown[] {
  if (kind === 'document') return [content];
  if (kind !== 'database' || !content || typeof content !== 'object') return [];
  const rows = (content as { rows?: unknown }).rows;
  return Array.isArray(rows)
    ? rows.map((row) => (row as { content?: unknown } | null)?.content)
    : [];
}

/** Le carnet a-t-il une page qui porte sa taille ? `size` absent ou nul : pas de taille propre. */
function hasSizedPage(notebook: unknown): boolean {
  if (!notebook || typeof notebook !== 'object') return false;
  const pages = (notebook as { pages?: unknown }).pages;
  return (
    Array.isArray(pages) && pages.some((page) => (page as { size?: unknown } | null)?.size != null)
  );
}

const pagesOf = (notebook: unknown): unknown[] => {
  const pages = (notebook as { pages?: unknown } | null)?.pages;
  return Array.isArray(pages) ? pages : [];
};
/** Identifiant d'une page, comme le cœur le lit (`ynotebook::page_id`) : le sien, sinon son rang. */
const pageId = (page: unknown, index: number): string => {
  const id = (page as { id?: unknown } | null)?.id;
  return typeof id === 'string' && id ? id : `p${index + 1}`;
};
const sizeOf = (page: unknown): unknown => (page as { size?: unknown } | null)?.size;

/**
 * Taille des pages d'un carnet que l'on demande d'écrire, comme dans le cœur
 * (`content::validate_page_sizes`, ADR 0022 §1) : une taille mal formée ou hors bornes est
 * refusée, jamais corrigée, sauf si la page la portait déjà telle quelle (contenu reçu). Rend la
 * raison du refus, ou `null`. Depuis le lot 4, l'interface écrit `size` : sans cette règle, le
 * moteur de démonstration accepterait une taille que le cœur refuse, et aucun essai joué avec lui
 * ne verrait un enregistrement refusé.
 */
export function demoPageSizeError(previous: unknown, next: unknown): string | null {
  const kept = new Map(pagesOf(previous).map((page, i) => [pageId(page, i), sizeOf(page)]));
  for (const [index, page] of pagesOf(next).entries()) {
    const size = sizeOf(page);
    // `size` absent ou nul : pas de taille propre.
    if (size == null || sizeCanBeCopied({ size })) continue;
    const id = pageId(page, index);
    if (kept.has(id) && JSON.stringify(kept.get(id)) === JSON.stringify(size)) continue;
    // i18n-ignore : détail technique, celui du cœur.
    return `page « ${id} » : taille mal formée ou hors bornes`;
  }
  return null;
}

/** Schéma d'une page de type `kind`, au schéma `previous`, qui reçoit `content`. */
export function demoSchemaAfter(kind: string, previous: number, content: unknown): number {
  // Carnet : du schéma 2 au 3 à sa première page de taille propre. Un carnet d'une page
  // (schéma 1) est converti d'abord, un schéma plus récent n'est jamais touché.
  if (kind === 'notebook')
    return previous >= NOTEBOOK_SCHEMA && previous < SIZED_PAGE_SCHEMA && hasSizedPage(content)
      ? SIZED_PAGE_SCHEMA
      : previous;
  const mayRise =
    (kind === 'document' || kind === 'database') && previous < ATTACHMENT_IMAGE_SCHEMA;
  return mayRise && documents(kind, content).some(citesAttachmentImage)
    ? ATTACHMENT_IMAGE_SCHEMA
    : previous;
}

/**
 * Pages du moteur de démonstration : comme dans le cœur, le schéma est posé à chaque écriture,
 * d'où qu'elle vienne (éditeur, fiche d'une ligne, import, version restaurée), et jamais par
 * l'appelant.
 */
export class DemoPages extends Map<string, Page> {
  override set(id: string, page: Page): this {
    const schema = demoSchemaAfter(page.kind, page.schema, page.content);
    return super.set(id, schema === page.schema ? page : { ...page, schema });
  }
}
