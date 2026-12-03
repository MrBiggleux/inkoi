import type { Editor } from '@tiptap/core';
import { addRow, readDatabase } from '@/features/database/ops';
import { afterBlock } from '@/features/editor/nesting';
import { titleProperty } from '@/features/database/values';
import { backend } from '@/lib/backend';
import type { PageSummary } from '@/lib/types';

/**
 * Passage entre l'éditeur et l'IA (#104) : le texte choisi part en Markdown (titres, listes,
 * gras, liens gardés) et la réponse revient en blocs (`insertMarkdown`).
 */

/*
 * Images d'un texte confié à l'IA. Une image en pièce jointe n'a pas d'adresse, et une image
 * `data:` en a une de plusieurs centaines de Ko : ni l'une ni l'autre ne part. Le Markdown les
 * cite par un repère (`![texte](inkoi-image:1a2b3c4d)`) ; quand la réponse revient avec ce repère,
 * le bloc retrouve ses attributs (pièce jointe, légende, largeur). Sans cela, « Remplacer » rendait
 * un bloc image vide à la place de l'image.
 */
/**
 * Un repère, même abîmé ou déguisé par le modèle (casse, chiffre manquant, `https://` ou `./` devant,
 * deux-points encodé) : c'est le mot qui le dit, où qu'il soit dans l'adresse.
 */
const TOKEN = /inkoi-image(?::|%3a)([0-9a-f]{8})?/i;
/** Images en attente de leur réponse, par éditeur ; les plus anciennes sortent. */
const held = new WeakMap<Editor, Map<string, Record<string, unknown>>>();
const HELD_MAX = 200;

interface JsonNode {
  type?: string;
  attrs?: Record<string, unknown>;
  content?: JsonNode[];
}

const newToken = () => {
  const bytes = crypto.getRandomValues(new Uint8Array(4));
  return `inkoi-image:${[...bytes].map((b) => b.toString(16).padStart(2, '0')).join('')}`;
};

/** Contenu où chaque image qui ne doit pas partir est remplacée par son repère. */
function withImageTokens(editor: Editor, nodes: JsonNode[]): JsonNode[] {
  return nodes.map((node) => {
    if (node.type === 'image') {
      const attrs = node.attrs ?? {};
      const local =
        !!attrs.attachment || (typeof attrs.src === 'string' && /^data:/i.test(attrs.src));
      if (!local) return node;
      const images = held.get(editor) ?? new Map<string, Record<string, unknown>>();
      held.set(editor, images);
      const token = newToken();
      images.set(token, attrs);
      // Une `Map` garde l'ordre d'insertion : la première clé est la plus ancienne.
      for (const old of images.keys()) {
        if (images.size <= HELD_MAX) break;
        images.delete(old);
      }
      return { ...node, attrs: { src: token, alt: attrs.alt ?? null, title: attrs.title ?? null } };
    }
    return node.content ? { ...node, content: withImageTokens(editor, node.content) } : node;
  });
}

/** Texte de la sélection en Markdown ; texte brut si le Markdown n'est pas disponible. */
export function selectionMarkdown(editor: Editor, from: number, to: number): string {
  const slice = editor.state.doc.slice(from, to);
  const content = withImageTokens(editor, slice.content.toJSON() as JsonNode[]);
  const markdown = editor.markdown?.serialize({ type: 'doc', content });
  return markdown?.trim() || editor.state.doc.textBetween(from, to, '\n');
}

/** Remplace `from`–`to` (ou insère en `from` si égaux) par les blocs d'une réponse Markdown. */
export function insertMarkdown(editor: Editor, from: number, to: number, markdown: string) {
  return editor
    .chain()
    .focus()
    .insertContentAt({ from, to }, markdown, { contentType: 'markdown' })
    .command(({ tr }) => {
      // Les images citées par leur repère reprennent leurs attributs ; un repère inconnu (la
      // réponse l'a inventé ou abîmé) laisse un bloc image vide, jamais une adresse fausse.
      const images = held.get(editor);
      tr.doc.descendants((node, pos) => {
        if (node.type.name !== 'image' || !TOKEN.test(String(node.attrs.src ?? ''))) return;
        // Rendu tel quel, ou seulement changé de casse : l'image est retrouvée. Sinon le bloc
        // reste vide ; un repère n'est jamais gardé comme adresse (il serait enregistré tel quel).
        const digits = TOKEN.exec(String(node.attrs.src))?.[1];
        const original = digits ? images?.get(`inkoi-image:${digits.toLowerCase()}`) : undefined;
        tr.setNodeMarkup(pos, undefined, {
          ...node.attrs,
          src: null,
          ...original,
          // Le texte de remplacement peut avoir été réécrit (traduction) : celui de la réponse.
          alt: node.attrs.alt ?? original?.alt ?? null,
        });
      });
      return true;
    })
    .run();
}

/**
 * Insère une réponse Markdown après le bloc du curseur, dans son conteneur (ou à la fin de la page
 * sans sélection), sans couper le paragraphe en cours.
 */
export function insertAfterSelection(editor: Editor, markdown: string) {
  const { $to } = editor.state.selection;
  const at =
    editor.isFocused || $to.pos > 1
      ? afterBlock(editor.state.doc, $to.pos)
      : editor.state.doc.content.size;
  return insertMarkdown(editor, at, at, markdown);
}

/** Bases proposées pour les tâches extraites : celle qui s'appelle « Tâches » (ou proche) d'abord. */
export function taskDatabases(pages: readonly PageSummary[]): PageSummary[] {
  const bases = pages.filter((p) => p.kind === 'database');
  const tasks = (p: PageSummary) => (/t[âa]ch|task|zadat/i.test(p.title) ? 0 : 1);
  return [...bases].sort((a, b) => tasks(a) - tasks(b));
}

/** Ajoute une ligne par tâche (titre de la ligne) à la fin d'une base ; renvoie leur nombre. */
export async function addTasksToDatabase(pageId: string, tasks: string[]): Promise<number> {
  const page = await backend.getPage(pageId);
  let db = readDatabase(page.content);
  const title = titleProperty(db);
  for (const task of tasks) [db] = addRow(db, { [title.id]: task });
  await backend.updatePage(pageId, { content: db });
  return tasks.length;
}
