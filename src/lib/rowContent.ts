/**
 * Contenu riche des lignes d'une base (#163) : règles partagées par l'interface et le moteur de
 * démonstration, mêmes que le cœur (`crates/inkoi-core/src/db_rows.rs`).
 *
 * Le contenu d'une ligne (document ProseMirror) ne voyage pas avec la base : l'interface n'en
 * reçoit qu'un aperçu (`preview`) et le charge à l'ouverture de la fiche.
 */

/**
 * Ticket lié à une carte : bloc Jira ou issue GitHub (C3.6) dans son contenu. Pour GitHub, `key`
 * est `owner/repo#n` et `status` l'état gardé dans le bloc : `open`, `closed` ou `not-planned`.
 */
export interface RowTicket {
  kind: 'jira' | 'github';
  key: string;
  status: string | null;
  category: string | null;
}

/** État d'une issue GitHub → statut et catégorie du ticket, comme `db_rows::preview`. */
function githubTicket(attrs: Node): RowTicket | null {
  const key = typeof attrs.reference === 'string' ? attrs.reference : '';
  if (!key) return null;
  const issue = isNode(attrs.issue) ? attrs.issue : null;
  const [status, category] =
    issue?.state === 'open'
      ? ['open', 'indeterminate']
      : issue?.state === 'closed'
        ? issue.stateReason === 'not-planned'
          ? ['not-planned', 'new']
          : ['closed', 'done']
        : [null, null];
  return { kind: 'github', key, status, category };
}

/** Aperçu du contenu d'une ligne, affiché sur sa carte. */
export interface RowPreview {
  /** Cases cochées, cases au total. */
  tasks?: [number, number];
  tickets?: RowTicket[];
  /** Début du texte (200 caractères au plus). */
  text?: string;
}

const PREVIEW_TEXT = 200;

type Node = Record<string, unknown>;
const isNode = (value: unknown): value is Node =>
  !!value && typeof value === 'object' && !Array.isArray(value);

/** Document tiré des notes en texte d'une ligne (versions d'avant) : un paragraphe par ligne. */
export function notesToDoc(notes: string) {
  return {
    type: 'doc',
    content: notes.split('\n').map((line) => {
      const text = line.endsWith('\r') ? line.slice(0, -1) : line;
      return text
        ? { type: 'paragraph', content: [{ type: 'text', text }] }
        : { type: 'paragraph' };
    }),
  };
}

/** Aperçu d'un contenu de ligne (`null` : rien à montrer). Même calcul que `db_rows::preview`. */
export function rowPreview(content: unknown): RowPreview | null {
  let done = 0;
  let total = 0;
  const tickets: RowTicket[] = [];
  let text = '';
  const walk = (node: unknown): void => {
    if (Array.isArray(node)) return node.forEach(walk);
    if (!isNode(node)) return;
    const attrs = isNode(node.attrs) ? node.attrs : {};
    if (node.type === 'taskItem') {
      total++;
      if (attrs.checked === true) done++;
    } else if (node.type === 'jiraIssue') {
      const issue = isNode(attrs.issue) ? attrs.issue : null;
      const key = String(issue?.key ?? attrs.reference ?? '');
      if (key) {
        const status = issue && isNode(issue.status) ? issue.status : null;
        tickets.push({
          kind: 'jira',
          key,
          status: typeof status?.name === 'string' ? status.name : null,
          category: typeof status?.category === 'string' ? status.category : null,
        });
      }
    } else if (node.type === 'githubIssue') {
      const ticket = githubTicket(attrs);
      if (ticket) tickets.push(ticket);
    } else if (node.type === 'text' && [...text].length < PREVIEW_TEXT) {
      if (typeof node.text === 'string') {
        if (text && !text.endsWith(' ')) text += ' ';
        text += node.text.trim();
      }
    }
    walk(node.content);
  };
  walk(content);
  text = [...text].slice(0, PREVIEW_TEXT).join('');
  if (!total && !tickets.length && !text) return null;
  return {
    ...(total ? { tasks: [done, total] as [number, number] } : {}),
    ...(tickets.length ? { tickets } : {}),
    ...(text ? { text } : {}),
  };
}

/**
 * Lignes d'une base pour l'interface : le contenu riche de chacune remplacé par son aperçu
 * (même règle que `db_rows::light_rows`).
 */
export function lightRows<T>(content: T): T {
  if (!isNode(content) || !Array.isArray(content.rows)) return content;
  return {
    ...content,
    rows: content.rows.map((row: unknown) => {
      if (!isNode(row) || !('content' in row)) return row;
      const { content: rich, ...rest } = row;
      const preview = rowPreview(rich);
      return preview ? { ...rest, preview } : rest;
    }),
  };
}
