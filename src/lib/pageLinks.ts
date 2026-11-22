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
    if ((n.type === 'pageMention' || n.type === 'pageLink') && typeof n.attrs?.pageId === 'string')
      ids.add(n.attrs.pageId);
    // Note de bas de page (L1.1) : ses mentions sont dans son attribut `content`, comme le cœur.
    if (n.type === 'footnote') visit(n.attrs?.content);
    visit(n.content);
  };
  visit(content);
  return ids;
}
