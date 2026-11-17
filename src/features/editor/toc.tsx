import { mergeAttributes, Node, type Editor } from '@tiptap/core';
import type { Node as PMNode } from '@tiptap/pm/model';
import { TextSelection } from '@tiptap/pm/state';
import {
  NodeViewWrapper,
  ReactNodeViewRenderer,
  useEditorState,
  type ReactNodeViewProps,
} from '@tiptap/react';
import { ListTree } from 'lucide-react';
import { useT } from '@/i18n';
import { scrollBehavior } from '@/lib/motion';

export interface HeadingEntry {
  pos: number;
  level: number;
  text: string;
}

/** Titres d'un document, titres dépliants compris, dans l'ordre. */
export function headingsOf(doc: PMNode): HeadingEntry[] {
  const headings: HeadingEntry[] = [];
  doc.descendants((node, pos) => {
    if (node.type.name === 'heading') {
      if (node.textContent.trim())
        headings.push({ pos, level: Number(node.attrs.level) || 1, text: node.textContent });
      return false;
    }
    // Titre dépliant : son résumé porte le texte.
    if (node.type.name === 'details' && node.attrs.heading) {
      const summary = node.firstChild;
      if (summary?.textContent.trim())
        headings.push({ pos, level: Number(node.attrs.heading), text: summary.textContent });
    }
    return true;
  });
  return headings;
}

/** Fait défiler jusqu'au titre et y place le curseur (bloc Sommaire, panneau Sommaire). */
export function scrollToHeading(editor: Editor, pos: number) {
  const dom = editor.view.nodeDOM(pos);
  if (dom instanceof HTMLElement)
    dom.scrollIntoView({ behavior: scrollBehavior(), block: 'start' });
  const inside = Math.min(pos + 1, editor.state.doc.content.size);
  editor.view.dispatch(
    editor.state.tr.setSelection(TextSelection.near(editor.state.doc.resolve(inside))),
  );
  editor.view.focus();
}

function TocView({ editor, selected }: ReactNodeViewProps) {
  // Se met à jour à chaque modification du document.
  const t = useT();
  const headings =
    useEditorState({ editor, selector: ({ editor: e }) => headingsOf(e.state.doc) }) ?? [];
  const minLevel = Math.min(...headings.map((h) => h.level), 3);
  return (
    <NodeViewWrapper
      className={`toc-block${selected ? ' is-selected' : ''}`}
      contentEditable={false}
    >
      <p className="toc-title">
        <ListTree size={14} /> {t('editor.toc.title')}
      </p>
      {headings.length ? (
        <nav aria-label={t('editor.toc.title')}>
          {headings.map((h) => (
            <button
              key={h.pos}
              type="button"
              className="toc-entry"
              style={{ paddingLeft: `${(h.level - minLevel) * 16 + 8}px` }}
              onClick={() => scrollToHeading(editor, h.pos)}
            >
              {h.text}
            </button>
          ))}
        </nav>
      ) : (
        <p className="toc-empty">{t('editor.toc.empty')}</p>
      )}
    </NodeViewWrapper>
  );
}

/** Table des matières générée à partir des titres du document, à jour en direct. */
export const TableOfContents = Node.create({
  name: 'tableOfContents',
  group: 'block',
  atom: true,
  draggable: true,

  parseHTML() {
    return [{ tag: 'nav[data-type="toc"]' }];
  },

  renderHTML({ HTMLAttributes }) {
    return ['nav', mergeAttributes(HTMLAttributes, { 'data-type': 'toc' })];
  },

  addNodeView() {
    return ReactNodeViewRenderer(TocView);
  },
});
