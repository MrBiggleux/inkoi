/**
 * Notes de bas de page (L1.1, ADR 0016 §2) : logique pure, sans TipTap ni DOM, partagée par
 * l'éditeur et les exports. Une note est un nœud en ligne `footnote` dont le texte est un
 * attribut `content` : le contenu en ligne d'un paragraphe ProseMirror (texte, marques, liens,
 * mentions, sauts de ligne). Son numéro n'est jamais enregistré : il découle de l'ordre du
 * document.
 */

/** Nom du nœud dans le schéma, l'export JSON et le cœur Rust. */
export const FOOTNOTE = 'footnote';

/** Nœud en ligne tel que sérialisé en JSON (texte d'une note). */
export interface InlineJSON {
  type: string;
  text?: string;
  attrs?: Record<string, unknown>;
  marks?: { type: string; attrs?: Record<string, unknown> }[];
  content?: InlineJSON[];
}

const isNode = (value: unknown): value is InlineJSON =>
  !!value && typeof value === 'object' && typeof (value as InlineJSON).type === 'string';

/**
 * Texte d'une note d'après les attributs du nœud. Tolère un attribut absent ou abîmé (version
 * plus ancienne, contenu illisible) : rien n'est inventé, les éléments inconnus sont gardés.
 */
export function readFootnote(attrs: Record<string, unknown> | null | undefined): InlineJSON[] {
  const raw = attrs?.content;
  return Array.isArray(raw) ? raw.filter(isNode) : [];
}

/** Texte brut d'une note (infobulle, recherche, nom accessible) ; les mentions gardent leur nom. */
export function footnoteText(content: readonly InlineJSON[]): string {
  let out = '';
  for (const node of content) {
    switch (node.type) {
      case 'text':
        out += node.text ?? '';
        break;
      case 'hardBreak':
        out += ' ';
        break;
      case 'pageMention':
        out += String(node.attrs?.title ?? '');
        break;
      case 'personMention':
        out += `@${String(node.attrs?.name ?? '')}`;
        break;
      case 'dateMention':
        out += String(node.attrs?.date ?? '');
        break;
      case 'mathInline':
        out += String(node.attrs?.latex ?? '');
        break;
      default:
        out += footnoteText(node.content ?? []);
    }
  }
  return out;
}

/** Une note sans texte ni élément (mention, formule) : elle est retirée à la fermeture. */
export function isEmptyFootnote(content: readonly InlineJSON[]): boolean {
  return content.every((node) =>
    node.type === 'text' ? !node.text?.trim() : node.type === 'hardBreak',
  );
}

/** Aperçu d'une note sur une ligne, pour une infobulle. */
export function footnotePreview(content: readonly InlineJSON[], max = 160): string {
  const text = footnoteText(content).replace(/\s+/g, ' ').trim();
  return text.length > max ? `${text.slice(0, max - 1)}…` : text;
}
