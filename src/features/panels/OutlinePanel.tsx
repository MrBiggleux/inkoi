import type { Editor } from '@tiptap/core';
import { useEditorState } from '@tiptap/react';
import { ListTree } from 'lucide-react';
import { editorKey, useActiveEditor } from '@/features/editor/activeEditor';
import { headingsOf, scrollToHeading, type HeadingEntry } from '@/features/editor/toc';
import { useT } from '@/i18n';
import './panels.css';
import { EmptyState } from '@/components/Illustration';

/**
 * Panneau Sommaire (#82) : les titres du document ouvert, à jour en direct ; un clic y mène.
 * Rien à montrer pour une page qui n'est pas un document.
 */
export function OutlinePanel() {
  const t = useT();
  const editor = useActiveEditor((s) => s.editor);
  if (!editor) return <EmptyState kind="outline" compact title={t('panels.outline.noDocument')} />;
  return <Outline key={editorKey(editor)} editor={editor} />;
}

const sameHeadings = (a: HeadingEntry[] | null, b: HeadingEntry[] | null) =>
  !!a &&
  !!b &&
  a.length === b.length &&
  a.every((h, i) => h.pos === b[i].pos && h.level === b[i].level && h.text === b[i].text);

function Outline({ editor }: { editor: Editor }) {
  const t = useT();
  // Astuce React : `equalityFn` évite un nouveau rendu à chaque frappe hors des titres.
  const headings =
    useEditorState({
      editor,
      selector: ({ editor: e }) => (e ? headingsOf(e.state.doc) : []),
      equalityFn: sameHeadings,
    }) ?? [];
  if (!headings.length)
    return <EmptyState kind="outline" compact title={t('panels.outline.empty')} />;
  const minLevel = Math.min(...headings.map((h) => h.level));
  return (
    <nav className="outline-panel" aria-label={t('panels.outline.title')}>
      {headings.map((h) => (
        <button
          key={h.pos}
          type="button"
          className={`outline-entry level-${h.level - minLevel}`}
          onClick={() => scrollToHeading(editor, h.pos)}
        >
          {h.level - minLevel === 0 && <ListTree size={13} aria-hidden />}
          <span>{h.text}</span>
        </button>
      ))}
    </nav>
  );
}
