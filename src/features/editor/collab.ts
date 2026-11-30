import { Extension, type JSONContent } from '@tiptap/core';
import { Plugin, PluginKey, type Transaction } from '@tiptap/pm/state';
import { DocAttrStep } from '@tiptap/pm/transform';
import { ySyncPluginKey, yUndoPluginKey, yXmlFragmentToProsemirrorJSON } from '@tiptap/y-tiptap';
import * as Y from 'yjs';

/**
 * Documents en Yjs (#101, ADR 0005) : même forme que le cœur (`crates/inkoi-core/src/ydoc.rs`).
 *
 * - fragment XML `default` (option `field` de l'extension Collaboration) ;
 * - attributs du nœud racine (décorations de la page, #91) dans la carte `docAttrs`, que
 *   `y-tiptap` ne synchronise pas.
 */
export const FRAGMENT = 'default';
export const DOC_ATTRS = 'docAttrs';

type Json = JSONContent & Record<string, unknown>;

/** Nœuds texte voisins aux mêmes marques réunis, comme ProseMirror (même règle que le cœur). */
function mergeTexts(items: unknown[]): unknown[] {
  const out: Record<string, unknown>[] = [];
  for (const item of items as Record<string, unknown>[]) {
    const last = out.at(-1);
    if (
      last?.type === 'text' &&
      item?.type === 'text' &&
      JSON.stringify(last.marks) === JSON.stringify(item.marks)
    ) {
      out[out.length - 1] = {
        ...last,
        text: `${String(last.text ?? '')}${String(item.text ?? '')}`,
      };
      continue;
    }
    out.push(item);
  }
  return out;
}

/**
 * Forme comparable d'un JSON ProseMirror : attributs nuls et vides retirés, marques triées. Le
 * JSON de l'éditeur et celui que le cœur dérive d'un même `Y.Doc` ont la même forme normalisée
 * (même règle que `ydoc::normalize`).
 */
export function normalizePm(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(normalizePm);
  if (!value || typeof value !== 'object') return value;
  const source = value as Record<string, unknown>;
  const out: Record<string, unknown> = {};
  for (const [key, v] of Object.entries(source)) {
    if (key === 'attrs') {
      const attrs = Object.fromEntries(
        Object.entries((v ?? {}) as Record<string, unknown>).filter(([, x]) => x !== null),
      );
      if (Object.keys(attrs).length) out[key] = attrs;
    } else if (key === 'marks') {
      const marks = ((v as unknown[]) ?? []).map(normalizePm) as { type?: string }[];
      marks.sort((a, b) => (a.type ?? '').localeCompare(b.type ?? ''));
      if (marks.length) out[key] = marks;
    } else if (key === 'content') {
      const items = mergeTexts(((v as unknown[]) ?? []).map(normalizePm));
      if (items.length || source.type === 'doc') out[key] = items;
    } else {
      out[key] = normalizePm(v);
    }
  }
  return out;
}

/** JSON ProseMirror d'un `Y.Doc`, attributs du nœud racine compris (comme `ydoc::to_json`). */
export function yDocToJson(doc: Y.Doc): Json {
  const json = yXmlFragmentToProsemirrorJSON(doc.getXmlFragment(FRAGMENT)) as Json;
  const attrs = Object.fromEntries(
    Object.entries(doc.getMap(DOC_ATTRS).toJSON()).filter(([, v]) => v !== null),
  );
  return Object.keys(attrs).length ? { type: 'doc', attrs, content: json.content } : json;
}

/** Octets ↔ base64 (échanges avec le moteur). */
export function toBase64(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  }
  return btoa(binary);
}

export function fromBase64(text: string): Uint8Array {
  const binary = atob(text);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

const docAttrsKey = new PluginKey('inkoiDocAttrs');
const FROM_Y = 'fromY';

/**
 * Transaction de `DocAttrsSync` qui applique des attributs du nœud racine reçus du `Y.Doc`, et rien
 * d'autre : la garde d'écriture la laisse passer (`sharedContent.ts`).
 */
export const isDocAttrsFromY = (tr: Transaction): boolean =>
  tr.getMeta(docAttrsKey) === FROM_Y && tr.steps.every((step) => step instanceof DocAttrStep);

/**
 * Synchronise les attributs du nœud racine avec la carte `docAttrs` : une décoration posée ici
 * part avec le document, une décoration reçue s'affiche, et Ctrl+Z les annule comme le texte
 * (la carte entre dans la portée de l'historique de Yjs).
 */
export const DocAttrsSync = Extension.create<{ document: Y.Doc | null }>({
  name: 'docAttrsSync',
  addOptions: () => ({ document: null }),
  addProseMirrorPlugins() {
    const ydoc = this.options.document;
    if (!ydoc) return [];
    const map = ydoc.getMap<unknown>(DOC_ATTRS);
    return [
      new Plugin({
        key: docAttrsKey,
        view: (view) => {
          let applying = false;
          const fromY = () => {
            const { doc } = view.state;
            const tr = view.state.tr;
            for (const key of Object.keys(doc.type.spec.attrs ?? {})) {
              const value = map.has(key) ? map.get(key) : null;
              if (JSON.stringify(doc.attrs[key] ?? null) !== JSON.stringify(value ?? null)) {
                tr.setDocAttribute(key, value ?? null);
              }
            }
            if (!tr.docChanged) return;
            tr.setMeta('addToHistory', false);
            // Reçu de Yjs : passe aussi quand l'édition est suspendue (contenu inconnu), pour que
            // les décorations de la page restent affichées. La méta de `y-tiptap` franchit son
            // filtre ; la nôtre, la garde de `sharedContent.ts` (`isDocAttrsFromY`).
            tr.setMeta(ySyncPluginKey, {});
            tr.setMeta(docAttrsKey, FROM_Y);
            applying = true;
            try {
              view.dispatch(tr);
            } finally {
              applying = false;
            }
          };
          const observer = (_event: Y.YMapEvent<unknown>, txn: Y.Transaction) => {
            if (txn.origin !== ySyncPluginKey) fromY();
          };
          map.observe(observer);
          // Ctrl+Z annule aussi une décoration (historique de Yjs, pas celui de ProseMirror).
          const undo = yUndoPluginKey.getState(view.state) as
            { undoManager?: Y.UndoManager } | undefined;
          undo?.undoManager?.addToScope(map);
          fromY();
          return {
            update: (_view, previous) => {
              if (applying || previous.doc.attrs === view.state.doc.attrs) return;
              const attrs = view.state.doc.attrs;
              ydoc.transact(() => {
                for (const [key, value] of Object.entries(attrs)) {
                  const current = map.has(key) ? map.get(key) : null;
                  if (JSON.stringify(current ?? null) === JSON.stringify(value ?? null)) continue;
                  if (value === null || value === undefined) map.delete(key);
                  else map.set(key, value);
                }
              }, ySyncPluginKey);
            },
            destroy: () => map.unobserve(observer),
          };
        },
      }),
    ];
  },
});
