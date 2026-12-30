/**
 * Pages citées par un document : mentions `[[…]]`, blocs « page », citations de bloc et blocs
 * « Tableau blanc ». Miroir de `inkoi_core::links::extract` (#96), qui remplit l'index des
 * rétroliens côté cœur ; ici pour le moteur de démonstration et l'éditeur. Sans dépendance : les
 * moteurs l'importent.
 */

/**
 * Nœuds d'un document qui citent une page : miroir de `inkoi_core::links::LINK_NODES`. Le bloc
 * « Tableau blanc » (`whiteboardView`, ADR 0023 § 8) cite la page du tableau, pas son cadre.
 */
export const LINK_NODES: readonly string[] = [
  'pageMention',
  'pageLink',
  'blockRef',
  'whiteboardView',
];
const citesPage = (type: string | undefined) => !!type && LINK_NODES.includes(type);

interface LinkNode {
  type?: string;
  attrs?: { pageId?: unknown; rowId?: unknown; reference?: unknown; content?: unknown };
  content?: unknown;
}

/** Ligne visée par une mention ou un bloc « page » (`attrs.rowId`), `''` pour la page elle-même. */
const targetRow = (node: LinkNode): string =>
  (node.type === 'pageMention' || node.type === 'pageLink') && typeof node.attrs?.rowId === 'string'
    ? node.attrs.rowId
    : '';

export function linkedPageIds(content: unknown): Set<string> {
  const ids = new Set<string>();
  const visit = (node: unknown) => {
    if (Array.isArray(node)) {
      node.forEach(visit);
      return;
    }
    if (!node || typeof node !== 'object') return;
    const n = node as LinkNode;
    // Citation de bloc et bloc synchronisé (#21) : la page citée compte, comme dans le cœur. Une
    // mention ou un bloc « page » qui vise une ligne (ADR 0021 §5) cite la ligne, pas sa base.
    if (citesPage(n.type) && typeof n.attrs?.pageId === 'string' && !targetRow(n))
      ids.add(n.attrs.pageId);
    // Note de bas de page (L1.1) : ses mentions sont dans son attribut `content`, comme le cœur.
    if (n.type === 'footnote') visit(n.attrs?.content);
    visit(n.content);
  };
  visit(content);
  return ids;
}

/** Pages rattachées à un projet (C2.1) : miroir de la branche `Project` de `links::extract`. */
export function projectLinkIds(content: unknown): Set<string> {
  const links =
    content && typeof content === 'object' ? (content as { links?: unknown }).links : [];
  return new Set(
    (Array.isArray(links) ? links : []).flatMap((link: unknown) => {
      const id = link && typeof link === 'object' ? (link as { pageId?: unknown }).pageId : null;
      return typeof id === 'string' ? [id] : [];
    }),
  );
}

/**
 * Pages citées par le texte riche des objets d'un tableau blanc (`rich[].runs[].link.page`) :
 * miroir de la branche `Whiteboard` de `links::extract_rows`.
 */
export function boardLinkIds(content: unknown): Set<string> {
  const list = (value: unknown, field: string): Record<string, unknown>[] => {
    const items =
      value && typeof value === 'object' ? (value as Record<string, unknown>)[field] : [];
    return (Array.isArray(items) ? items : []).filter((item) => item && typeof item === 'object');
  };
  const pages = new Set<string>();
  for (const item of list(content, 'items')) {
    if (item.type !== 'note' && item.type !== 'shape' && item.type !== 'text') continue;
    for (const line of list(item, 'rich'))
      for (const run of list(line, 'runs')) {
        const page = (run.link as { page?: unknown } | null | undefined)?.page;
        if (typeof page === 'string' && page) pages.add(page);
      }
  }
  return pages;
}

/**
 * Cible d'une issue dans l'index des liens (C3.6) : `github:owner/repo#n` en minuscules, comme
 * `inkoi_core::links::issue_target` ; `null` si la référence n'a pas cette forme.
 */
export function issueTarget(reference: string): string | null {
  const m = /^([A-Za-z0-9._-]+)\/([A-Za-z0-9._-]+)#(\d+)$/.exec(reference.trim());
  if (!m || Number(m[3]) < 1) return null;
  return `github:${m[1].toLowerCase()}/${m[2].toLowerCase()}#${Number(m[3])}`;
}

/**
 * Issues citées par une page (blocs `githubIssue`) : d'un document, ou du contenu des lignes
 * d'une base (éléments de roadmap). Miroir des liens `issue` et `roadmap-item` du cœur.
 */
export function linkedIssues(kind: string, content: unknown): Set<string> {
  const targets = new Set<string>();
  const visit = (node: unknown) => {
    if (Array.isArray(node)) return node.forEach(visit);
    if (!node || typeof node !== 'object') return;
    const n = node as { type?: string; attrs?: { reference?: unknown; content?: unknown } };
    if (n.type === 'githubIssue' && typeof n.attrs?.reference === 'string') {
      const target = issueTarget(n.attrs.reference);
      if (target) targets.add(target);
    }
    if (n.type === 'footnote') visit(n.attrs?.content);
    visit((node as { content?: unknown }).content);
  };
  if (kind === 'document') visit(content);
  else if (kind === 'database' && content && typeof content === 'object') {
    const rows = (content as { rows?: unknown }).rows;
    for (const row of Array.isArray(rows) ? rows : [])
      if (row && typeof row === 'object') visit((row as { content?: unknown }).content);
  }
  return targets;
}

// --- Liens à la précision de la ligne (ADR 0021 §5) ---------------------------------------------

/** Ligne d'une base, désignée par sa base et son identifiant (ADR 0021 §1). */
export interface RowRef {
  pageId: string;
  rowId: string;
}

/** Titre et icône d'une ligne citée (`rows_labels`, `SearchRow` du cœur). */
export interface RowLabel {
  title: string;
  icon?: string;
}

/** Ligne proposée à la citation par « [[ » (`rows_search`) : son adresse et son libellé. */
export type RowHit = RowRef & RowLabel;

/** Source d'un rétrolien : une page, ou la ligne d'une base dont le contenu porte le lien. */
export interface LinkSource {
  pageId: string;
  rowId?: string;
}

/** Un lien : miroir de `inkoi_core::links::RowLink`. `''` : la page elle-même. */
export interface RowLink {
  sourceRow: string;
  target: string;
  targetRow: string;
  kind: string;
}

/**
 * Tous les liens d'une page, avec la ligne qui les porte et la ligne qu'ils visent. Miroir de
 * `inkoi_core::links::extract_rows`, pour le moteur de démonstration.
 */
export function extractLinks(kind: string, content: unknown): RowLink[] {
  const links = new Map<string, RowLink>();
  const add = (link: RowLink) =>
    links.set(`${link.sourceRow}\n${link.target}\n${link.targetRow}\n${link.kind}`, link);
  const visit = (node: unknown, sourceRow: string, issueKind: string) => {
    if (Array.isArray(node)) {
      for (const child of node) visit(child, sourceRow, issueKind);
      return;
    }
    if (!node || typeof node !== 'object') return;
    const n = node as LinkNode;
    if (citesPage(n.type) && typeof n.attrs?.pageId === 'string')
      add({ sourceRow, target: n.attrs.pageId, targetRow: targetRow(n), kind: n.type! });
    if (n.type === 'githubIssue' && typeof n.attrs?.reference === 'string') {
      const target = issueTarget(n.attrs.reference);
      if (target) add({ sourceRow, target, targetRow: '', kind: issueKind });
    }
    visit(n.content, sourceRow, issueKind);
    if (n.type === 'footnote') visit(n.attrs?.content, sourceRow, issueKind);
  };
  const object = content && typeof content === 'object' ? (content as Record<string, unknown>) : {};
  if (kind === 'document') visit(content, '', 'issue');
  else if (kind === 'database') {
    for (const property of Array.isArray(object.properties) ? object.properties : []) {
      const p = property as { type?: unknown; relation?: { databaseId?: unknown } } | null;
      const target = p?.type === 'relation' ? p.relation?.databaseId : null;
      if (typeof target === 'string' && target)
        add({ sourceRow: '', target, targetRow: '', kind: 'relation' });
    }
    for (const row of Array.isArray(object.rows) ? object.rows : []) {
      const r = row as { id?: unknown; content?: unknown } | null;
      if (r?.content !== undefined)
        visit(r.content, typeof r.id === 'string' ? r.id : '', 'roadmap-item');
    }
  } else if (kind === 'project') {
    for (const target of projectLinkIds(content))
      add({ sourceRow: '', target, targetRow: '', kind: 'projectLink' });
  } else if (kind === 'whiteboard') {
    for (const target of boardLinkIds(content))
      add({ sourceRow: '', target, targetRow: '', kind: 'whiteboardLink' });
  }
  return [...links.values()];
}

/**
 * Pages qui citent `target` elle-même (pas l'une de ses lignes), dans l'ordre de l'arborescence :
 * documents, projets, et bases (relations, pages citées dans le contenu de leurs lignes). Miroir
 * de `SqliteStore::backlinks`.
 */
export function citingPages(
  pages: Iterable<{ id: string; kind: string; content: unknown; position: number }>,
  target: string,
): string[] {
  return [...pages]
    .filter(
      (page) =>
        page.id !== target &&
        extractLinks(page.kind, page.content).some(
          (link) => link.target === target && !link.targetRow,
        ),
    )
    .sort((a, b) => a.position - b.position || a.id.localeCompare(b.id))
    .map((page) => page.id);
}

/**
 * Ce qui cite une page, ou l'une de ses lignes (`targetRow`), dans l'ordre de l'arborescence.
 * Miroir de `SqliteStore::backlinks_of` : une base qui ne cite la page que par ses lignes est
 * remplacée par ces lignes ; elle reste en son nom si elle la cite aussi par une relation.
 */
export function linkSources(
  pages: Iterable<{ id: string; kind: string; content: unknown; position: number }>,
  target: string,
  targetRow?: string | null,
): LinkSource[] {
  const row = targetRow || '';
  const found: (LinkSource & { position: number })[] = [];
  for (const page of pages) {
    const links = extractLinks(page.kind, page.content).filter(
      (link) => link.target === target && link.targetRow === row,
    );
    const rows = [...new Set(links.map((link) => link.sourceRow))].sort();
    if (row) {
      for (const sourceRow of rows)
        if (!(page.id === target && sourceRow === row))
          found.push({ pageId: page.id, rowId: sourceRow, position: page.position });
      continue;
    }
    if (page.id === target || !links.length) continue;
    const named = rows.filter(Boolean);
    if (!named.length || links.some((link) => link.kind === 'relation'))
      found.push({ pageId: page.id, rowId: '', position: page.position });
    for (const sourceRow of named)
      found.push({ pageId: page.id, rowId: sourceRow, position: page.position });
  }
  return found
    .sort(
      (a, b) =>
        a.position - b.position ||
        a.pageId.localeCompare(b.pageId) ||
        (a.rowId ?? '').localeCompare(b.rowId ?? ''),
    )
    .map(({ pageId, rowId }) => (rowId ? { pageId, rowId } : { pageId }));
}
