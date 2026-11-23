import type { Editor } from '@tiptap/core';
import { useEditorState } from '@tiptap/react';
import {
  Bold,
  ChevronDown,
  ChevronUp,
  Code,
  Italic,
  List,
  ListChecks,
  ListIndentDecrease,
  ListIndentIncrease,
  ListOrdered,
  Replace,
  Search,
  SlidersHorizontal,
  Strikethrough,
  X,
  type LucideIcon,
} from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { Select } from '@/bestiaire/Select';
import {
  changeIndent,
  formatState,
  setTextStyle,
  TEXT_STYLES,
  type TextStyleId,
} from '@/features/editor/blockFormat';
import { DocumentStats } from '@/features/writing/DocumentStats';
import { useT } from '@/i18n';
import { shortcutText } from '@/lib/shortcuts';
import { useLayout } from '@/store/layout';
import {
  closeSearch,
  replaceAll,
  replaceCurrent,
  searchState,
  setSearchQuery,
  stepMatch,
  useFindUi,
} from './pageSearch';

/**
 * Barre du document, en bas de la page : quelques commandes de mise en forme (la barre flottante
 * de la sélection reste), les mots, signes et temps de lecture, et la recherche dans la page
 * ({key:findInPage}) avec remplacement. Les boutons ne prennent pas le focus à l'éditeur : la
 * sélection reste en place.
 */

/** Le clic garde la sélection de l'éditeur (comme la barre flottante). */
const keepFocus = (event: { preventDefault(): void }) => event.preventDefault();

function readFormat(editor: Editor) {
  return {
    style: (formatState(editor).textStyle ?? '') as TextStyleId | '',
    bold: editor.isActive('bold'),
    italic: editor.isActive('italic'),
    strike: editor.isActive('strike'),
    code: editor.isActive('code'),
    bulletList: editor.isActive('bulletList'),
    orderedList: editor.isActive('orderedList'),
    taskList: editor.isActive('taskList'),
    editable: editor.isEditable,
  };
}
type Format = ReturnType<typeof readFormat>;
const sameFormat = (a: Format | null, b: Format | null) =>
  !!a && !!b && (Object.keys(a) as (keyof Format)[]).every((k) => a[k] === b[k]);

function Tool({
  icon: Icon,
  label,
  on,
  run,
}: {
  icon: LucideIcon;
  label: string;
  on?: boolean;
  run: () => void;
}) {
  return (
    <button
      type="button"
      className="doc-bar-tool"
      title={label}
      aria-label={label}
      aria-pressed={on}
      onMouseDown={keepFocus}
      onClick={run}
    >
      <Icon size={15} aria-hidden />
    </button>
  );
}

/** Commandes de mise en forme les plus courantes ; le reste dans le panneau Format. */
function FormatTools({ editor }: { editor: Editor }) {
  const t = useT();
  // Astuce React : `useEditorState` relit l'éditeur à chaque transaction, mais ne redessine la
  // barre que si un champ affiché change (`equalityFn`).
  const f = useEditorState({
    editor,
    selector: ({ editor: e }) => readFormat(e),
    equalityFn: sameFormat,
  });
  if (!f?.editable) return null;
  const chain = () => editor.chain().focus();
  return (
    <div className="doc-bar-format" role="group" aria-label={t('editor.docBar.format')}>
      <Select<TextStyleId | ''>
        className="doc-bar-style"
        aria-label={t('panels.format.style')}
        value={f.style}
        placeholder={t('editor.docBar.mixedStyle')}
        onChange={(style) => style && setTextStyle(editor, style)}
        options={TEXT_STYLES.map((style) => ({
          value: style,
          label: t(`panels.format.styles.${style}`),
        }))}
      />
      <span className="doc-bar-sep" aria-hidden />
      <Tool
        icon={Bold}
        label={t('editor.format.bold')}
        on={f.bold}
        run={() => chain().toggleBold().run()}
      />
      <Tool
        icon={Italic}
        label={t('editor.format.italic')}
        on={f.italic}
        run={() => chain().toggleItalic().run()}
      />
      <Tool
        icon={Strikethrough}
        label={t('editor.format.strike')}
        on={f.strike}
        run={() => chain().toggleStrike().run()}
      />
      <Tool
        icon={Code}
        label={t('editor.format.code')}
        on={f.code}
        run={() => chain().toggleCode().run()}
      />
      <span className="doc-bar-sep" aria-hidden />
      <Tool
        icon={List}
        label={t('panels.format.bulletList')}
        on={f.bulletList}
        run={() => chain().toggleBulletList().run()}
      />
      <Tool
        icon={ListOrdered}
        label={t('panels.format.orderedList')}
        on={f.orderedList}
        run={() => chain().toggleOrderedList().run()}
      />
      <Tool
        icon={ListChecks}
        label={t('panels.format.checkbox')}
        on={f.taskList}
        run={() => chain().toggleTaskList().run()}
      />
      <Tool
        icon={ListIndentDecrease}
        label={t('panels.format.outdent')}
        run={() => changeIndent(editor, -1)}
      />
      <Tool
        icon={ListIndentIncrease}
        label={t('panels.format.indent')}
        run={() => changeIndent(editor, 1)}
      />
      <span className="doc-bar-sep" aria-hidden />
      <Tool
        icon={SlidersHorizontal}
        label={t('editor.docBar.moreFormat')}
        run={() => useLayout.getState().show('format')}
      />
    </div>
  );
}

/** Champ de recherche et de remplacement, au-dessus de la ligne principale. */
function FindRow({ editor }: { editor: Editor }) {
  const t = useT();
  const token = useFindUi((s) => s.token);
  const [query, setQuery] = useState(() => {
    // Texte sélectionné sur une ligne : cherché d'emblée, comme dans les traitements de texte.
    const { from, to, empty } = editor.state.selection;
    const text = empty ? '' : editor.state.doc.textBetween(from, to, ' ');
    return text.includes('\n') || text.length > 100 ? '' : text;
  });
  const [replacement, setReplacement] = useState('');
  const [replacing, setReplacing] = useState(false);
  const [replaced, setReplaced] = useState<number | null>(null);
  const input = useRef<HTMLInputElement>(null);
  const state = useEditorState({
    editor,
    selector: ({ editor: e }) => {
      const s = searchState(e.state);
      return { total: s.matches.length, current: s.current };
    },
    equalityFn: (a, b) => !!a && !!b && a.total === b.total && a.current === b.current,
  });

  useEffect(() => {
    input.current?.focus();
    input.current?.select();
  }, [token]);
  // Recherche à chaque frappe (le calcul reste local et borné à MAX_MATCHES occurrences).
  useEffect(() => {
    setSearchQuery(editor, query);
  }, [editor, query]);

  const close = () => {
    useFindUi.getState().close();
    closeSearch(editor);
  };
  const total = state?.total ?? 0;
  const status = !query.trim()
    ? ''
    : total
      ? t('editor.docBar.count', { current: (state?.current ?? 0) + 1, total })
      : t('editor.docBar.noMatch');

  return (
    <div className="doc-bar-find" role="search" aria-label={t('editor.docBar.find')}>
      <div className="doc-bar-row">
        <Search size={14} aria-hidden className="faint" />
        <input
          ref={input}
          className="input doc-bar-input"
          type="search"
          value={query}
          placeholder={t('editor.docBar.findPlaceholder')}
          aria-label={t('editor.docBar.find')}
          // Échap ferme la recherche, pas la fenêtre ou le panneau autour.
          data-own-escape
          onChange={(e) => {
            setQuery(e.target.value);
            setReplaced(null);
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault();
              stepMatch(editor, e.shiftKey ? -1 : 1);
            } else if (e.key === 'Escape') {
              e.preventDefault();
              e.stopPropagation();
              close();
            }
          }}
        />
        <span className="doc-bar-count" role="status" aria-live="polite">
          {replaced !== null ? t('editor.docBar.replaced', { count: replaced }) : status}
        </span>
        <button
          type="button"
          className="doc-bar-tool"
          title={t('editor.docBar.previous')}
          aria-label={t('editor.docBar.previous')}
          disabled={!total}
          onClick={() => stepMatch(editor, -1)}
        >
          <ChevronUp size={15} aria-hidden />
        </button>
        <button
          type="button"
          className="doc-bar-tool"
          title={t('editor.docBar.next')}
          aria-label={t('editor.docBar.next')}
          disabled={!total}
          onClick={() => stepMatch(editor, 1)}
        >
          <ChevronDown size={15} aria-hidden />
        </button>
        {editor.isEditable && (
          <button
            type="button"
            className="doc-bar-tool"
            title={t('editor.docBar.replace')}
            aria-label={t('editor.docBar.replace')}
            aria-pressed={replacing}
            onClick={() => setReplacing((v) => !v)}
          >
            <Replace size={15} aria-hidden />
          </button>
        )}
        <button
          type="button"
          className="doc-bar-tool"
          title={t('editor.docBar.close')}
          aria-label={t('editor.docBar.close')}
          onClick={close}
        >
          <X size={15} aria-hidden />
        </button>
      </div>
      {replacing && editor.isEditable && (
        <div className="doc-bar-row">
          <Replace size={14} aria-hidden className="faint" />
          <input
            className="input doc-bar-input"
            value={replacement}
            placeholder={t('editor.docBar.replaceWith')}
            aria-label={t('editor.docBar.replaceWith')}
            data-own-escape
            onChange={(e) => setReplacement(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault();
                replaceCurrent(editor, replacement);
              } else if (e.key === 'Escape') {
                e.preventDefault();
                e.stopPropagation();
                close();
              }
            }}
          />
          <button
            type="button"
            className="btn small"
            disabled={!total}
            onClick={() => replaceCurrent(editor, replacement)}
          >
            {t('editor.docBar.replaceOne')}
          </button>
          <button
            type="button"
            className="btn small"
            disabled={!total}
            onClick={() => setReplaced(replaceAll(editor, replacement))}
          >
            {t('editor.docBar.replaceAll')}
          </button>
        </div>
      )}
    </div>
  );
}

export function DocumentBar({ editor }: { editor: Editor }) {
  const t = useT();
  const finding = useFindUi((s) => s.editor === editor);
  // Page quittée pendant une recherche : rien ne reste ouvert pour la suivante.
  useEffect(() => {
    return () => {
      if (useFindUi.getState().editor === editor) useFindUi.getState().close();
    };
  }, [editor]);
  return (
    <div className="doc-bar" aria-label={t('editor.docBar.label')} role="region">
      {finding && <FindRow editor={editor} />}
      <div className="doc-bar-row doc-bar-main">
        <FormatTools editor={editor} />
        <span className="spacer" />
        <DocumentStats editor={editor} />
        {!finding && (
          <button
            type="button"
            className="doc-bar-tool"
            title={t('editor.docBar.findTitle', { keys: shortcutText('findInPage', t) })}
            aria-label={t('editor.docBar.find')}
            onMouseDown={keepFocus}
            onClick={() => useFindUi.getState().open(editor)}
          >
            <Search size={15} aria-hidden />
          </button>
        )}
      </div>
    </div>
  );
}
