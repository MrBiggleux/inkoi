import type { Page } from '../types';

/*
 * Schéma d'une page après l'écriture d'un contenu, pour le moteur de démonstration seulement.
 * Approximation de la règle du cœur Rust (`content::schema_after`, ADR 0006 et ADR 0020 §7),
 * tenue par la suite de cas partagée `crates/inkoi-core/tests/fixtures/content_schema_cases.json`.
 * L'interface, elle, ne calcule jamais de schéma : elle lit celui que le moteur lui donne.
 */

/** Schéma d'un document ou d'une base qui cite une image en pièce jointe. */
const ATTACHMENT_IMAGE_SCHEMA = 2;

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

/** Schéma d'une page de type `kind`, au schéma `previous`, qui reçoit `content`. */
export function demoSchemaAfter(kind: string, previous: number, content: unknown): number {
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
