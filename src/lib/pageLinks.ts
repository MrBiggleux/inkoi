/**
 * Pages citées par un document : mentions `[[…]]` et blocs « page ». Miroir de
 * `inkoi_core::links::extract` (#96), qui remplit l'index des rétroliens côté cœur ; ici pour le
 * moteur de démonstration et l'éditeur. Sans dépendance : les moteurs l'importent.
 */
export function linkedPageIds(content: unknown): Set<string> {
  const ids = new Set<string>();
  const visit = (node: unknown) => {
    if (Array.isArray(node)) {
      node.forEach(visit);
      return;
    }
    if (!node || typeof node !== 'object') return;
    const n = node as {
      type?: string;
      attrs?: { pageId?: unknown; content?: unknown };
      content?: unknown;
    };
    // Citation de bloc et bloc synchronisé (#21) : la page citée compte, comme dans le cœur.
    if (
      (n.type === 'pageMention' || n.type === 'pageLink' || n.type === 'blockRef') &&
      typeof n.attrs?.pageId === 'string'
    )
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
