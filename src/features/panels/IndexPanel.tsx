import type { Editor } from '@tiptap/core';
import { useEditorState } from '@tiptap/react';
import { Pencil } from 'lucide-react';
import { memo } from 'react';
import { EmptyState } from '@/components/Illustration';
import { editorKey, useActiveEditor } from '@/features/editor/activeEditor';
import {
  groupIndexTerms,
  indexTermsOf,
  openIndexTerm,
  revealIndexTerm,
  type IndexGroup,
  type IndexOccurrence,
} from '@/features/editor/indexTerms';
import { useLocale, useT } from '@/i18n';
import { shortcutText } from '@/lib/shortcuts';
import './panels.css';

/**
 * Panneau Index (L1.7) : les termes marqués du document ouvert, regroupés et triés comme dans la
 * page Index du livre. Un numéro mène à l'occurrence ; le crayon rouvre sa fenêtre.
 */
export function IndexPanel() {
  const t = useT();
  const editor = useActiveEditor((s) => s.editor);
  if (!editor) return <EmptyState kind="outline" compact title={t('panels.index.noDocument')} />;
  return <IndexTerms key={editorKey(editor)} editor={editor} />;
}

const sameTerms = (a: IndexOccurrence[] | null, b: IndexOccurrence[] | null) =>
  !!a &&
  !!b &&
  a.length === b.length &&
  a.every(
    (o, i) =>
      o.from === b[i].from && o.to === b[i].to && o.entry === b[i].entry && o.sub === b[i].sub,
  );

function IndexTerms({ editor }: { editor: Editor }) {
  const t = useT();
  const locale = useLocale();
  // Astuce React : `equalityFn` évite un nouveau rendu à chaque frappe hors des termes.
  const terms =
    useEditorState({
      editor,
      selector: ({ editor: e }) => (e ? indexTermsOf(e.state.doc) : []),
      equalityFn: sameTerms,
    }) ?? [];
  if (!terms.length)
    return (
      <EmptyState
        kind="outline"
        compact
        title={t('panels.index.empty', { keys: shortcutText('indexTerm', t) })}
      />
    );
  const groups = groupIndexTerms(terms, locale);
  return (
    <div className="side-panel index-panel">
      <p className="hint">
        {t('panels.index.count', { count: groups.length, n: groups.length })} ·{' '}
        {t('panels.index.hint')}
      </p>
      <ul className="index-entries">
        {groups.map((group) => (
          <IndexEntryRow key={group.entry} group={group} editor={editor} />
        ))}
      </ul>
    </div>
  );
}

const IndexEntryRow = memo(function IndexEntryRow({
  group,
  editor,
}: {
  group: IndexGroup;
  editor: Editor;
}) {
  return (
    <li>
      <Occurrences term={group.entry} occurrences={group.occurrences} editor={editor} />
      {group.subs.length > 0 && (
        <ul>
          {group.subs.map((sub) => (
            <li key={sub.sub}>
              <Occurrences
                term={sub.sub}
                label={`${group.entry} › ${sub.sub}`}
                occurrences={sub.occurrences}
                editor={editor}
              />
            </li>
          ))}
        </ul>
      )}
    </li>
  );
});

function Occurrences({
  term,
  label = term,
  occurrences,
  editor,
}: {
  term: string;
  label?: string;
  occurrences: IndexOccurrence[];
  editor: Editor;
}) {
  const t = useT();
  return (
    <div className="index-entry">
      <span className="index-entry-term">{term}</span>
      <span className="index-entry-refs">
        {occurrences.map((o, i) => (
          <button
            key={o.from}
            type="button"
            className="index-ref"
            aria-label={t('panels.index.occurrence', { n: i + 1, term: label })}
            onClick={() => revealIndexTerm(editor, o)}
          >
            {i + 1}
          </button>
        ))}
        {occurrences.length > 0 && (
          <button
            type="button"
            className="icon-btn small"
            aria-label={t('panels.index.edit', { term: label })}
            data-tip={t('panels.index.edit', { term: label })}
            onClick={() => {
              revealIndexTerm(editor, occurrences[0]);
              openIndexTerm(editor);
            }}
          >
            <Pencil size={13} aria-hidden />
          </button>
        )}
      </span>
    </div>
  );
}
