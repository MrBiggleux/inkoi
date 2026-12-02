import { isAttachmentId } from './attachmentId';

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
  /**
   * Première image du contenu, pour la carte de la ligne : une pièce jointe ou une adresse `https:`
   * courte, recopiée ; `true` pour une autre image (`data:`, adresse trop longue), que la carte va
   * chercher dans le contenu. Absente : le contenu n'a pas d'image. La carte sait ainsi, sans lire
   * le contenu, si elle a un cadre.
   */
  image?: string | true;
}

const PREVIEW_TEXT = 200;
/** Longueur d'une adresse d'image recopiée dans l'aperçu ; au-delà, `image: true`. */
const PREVIEW_IMAGE_URL = 2048;

/** Image `data:` qu'une carte sait afficher (même règle que `isSafeImage`, `features/cover`). */
const SAFE_DATA_IMAGE = /^data:image\/(png|jpe?g|gif|webp|avif);/i;

/**
 * Image d'un contenu que la carte sait afficher, et comment l'aperçu la porte (même règle que le
 * cœur, `db_rows::preview_image`) : `'copy'` pour une pièce jointe ou une adresse `https://` courte,
 * recopiées ; `'read'` pour une image `data:` sûre ou une adresse plus longue, que la carte lit dans
 * le contenu ; `null` pour une image que la carte ne saurait pas afficher (`http:`, SVG `data:`,
 * adresse mal formée, identifiant douteux), passée au profit de la suivante.
 */
export function cardImageKind(ref: string): 'copy' | 'read' | null {
  if (isAttachmentId(ref)) return 'copy';
  if (/^https:\/\//i.test(ref)) return ref.length <= PREVIEW_IMAGE_URL ? 'copy' : 'read';
  return SAFE_DATA_IMAGE.test(ref) ? 'read' : null;
}

/** Image de l'aperçu : la référence, `true` (à lire dans le contenu), ou rien. */
function previewImage(ref: string): string | true | undefined {
  const kind = cardImageKind(ref);
  return kind === 'copy' ? ref : kind === 'read' ? true : undefined;
}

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
  let image: string | true | undefined;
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
    } else if (node.type === 'image' && image === undefined) {
      // Même ordre que l'éditeur (`imageSource.ts`) : la pièce jointe, sinon l'adresse.
      const attachment = typeof attrs.attachment === 'string' ? attrs.attachment : '';
      const src = typeof attrs.src === 'string' ? attrs.src : '';
      const ref = isAttachmentId(attachment) ? attachment : src;
      if (ref) image = previewImage(ref);
    } else if (
      node.type === 'attachment' &&
      image === undefined &&
      typeof attrs.id === 'string' &&
      typeof attrs.mime === 'string' &&
      attrs.mime.startsWith('image/')
    ) {
      // Une pièce jointe n'est qu'un identifiant : rien d'autre ne s'affiche.
      if (isAttachmentId(attrs.id)) image = attrs.id;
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
  if (!total && !tickets.length && !text && image === undefined) return null;
  return {
    ...(total ? { tasks: [done, total] as [number, number] } : {}),
    ...(tickets.length ? { tickets } : {}),
    ...(text ? { text } : {}),
    ...(image !== undefined ? { image } : {}),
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
