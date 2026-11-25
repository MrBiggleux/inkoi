/**
 * Ajout de blocs à la fin d'un document (JSON ProseMirror), partagé par la liste de courses (D7.6)
 * et « Déplacer vers… » (texte sélectionné envoyé vers une autre page).
 */
type Node = Record<string, unknown>;
type JsonLike = { type?: unknown; content?: unknown[]; text?: unknown };

/** Contenu d'une page existante, `blocks` ajoutés à la fin. */
export function appendBlocks(content: unknown, blocks: readonly Node[]): Node {
  const doc = (content ?? {}) as { type?: unknown; content?: unknown };
  const body = Array.isArray(doc.content) ? (doc.content as Node[]) : [];
  // Un document vide (un paragraphe vide) est remplacé plutôt que gardé en tête.
  const empty =
    body.length === 1 &&
    (body[0] as JsonLike).type === 'paragraph' &&
    !(body[0] as JsonLike).content?.length;
  return { type: 'doc', content: [...(empty ? [] : body), ...blocks] };
}

/** Texte brut de blocs, sans mise en forme. */
export function blocksText(blocks: readonly unknown[]): string {
  const parts: string[] = [];
  const walk = (node: unknown) => {
    const n = node as JsonLike;
    if (typeof n?.text === 'string') parts.push(n.text);
    if (Array.isArray(n?.content)) {
      n.content.forEach(walk);
      if (n.type !== 'text') parts.push(' ');
    }
  };
  blocks.forEach(walk);
  return parts.join('').replace(/\s+/g, ' ').trim();
}

/**
 * Début du texte : les premiers mots, au plus `max` caractères, coupés entre deux mots. Titre
 * proposé pour une nouvelle page (sans points de suspension) ou aperçu (`ellipsis`).
 */
export function titleFrom(blocks: readonly unknown[], max = 60, ellipsis = false): string {
  const text = blocksText(blocks);
  if (text.length <= max) return text;
  const cut = text.slice(0, max);
  const space = cut.lastIndexOf(' ');
  const start = (space > max / 2 ? cut.slice(0, space) : cut).replace(/[\s,;:.«(-]+$/u, '');
  return ellipsis ? `${start}…` : start;
}
