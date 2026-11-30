import type { Editor } from '@tiptap/core';
import { useEditorState } from '@tiptap/react';
import {
  Bold,
  ChevronDown,
  ChevronUp,
  Code,
  Hash,
  Italic,
  List,
  ListChecks,
  ListCollapse,
  ListIndentDecrease,
  ListIndentIncrease,
  ListOrdered,
  Minus,
  PanelRightOpen,
  Quote,
  Redo2,
  Replace,
  Search,
  SlidersHorizontal,
  Strikethrough,
  TextAlignCenter,
  TextAlignEnd,
  TextAlignJustify,
  TextAlignStart,
  Underline,
  Undo2,
  X,
  type LucideIcon,
} from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Select } from '@/bestiaire/Select';
import { FONTS } from '@/features/appearance/model';
import { insertToggle } from '@/features/editor/blocks';
import {
  changeIndent,
  formatState,
  setAlign,
  setFont,
  setTextStyle,
  TEXT_STYLES,
  type Align,
  type TextStyleId,
} from '@/features/editor/blockFormat';
import type { FontStack } from '@/features/theme/tokens';
import { useT } from '@/i18n';
import { shortcutText, type ShortcutName } from '@/lib/shortcuts';
import { useLayout } from '@/store/layout';
import { useThemeStore } from '@/store/theme';
import { LinkButton } from './LinkTools';
import { interpretMarkdown } from './markdown';
import {
  closeSearch,
  replaceAll,
  replaceCurrent,
  searchState,
  setSearchQuery,
  stepMatch,
  useFindUi,
} from './pageSearch';
import { TextColorMenu } from './TextColorMenu';
import { useActiveEditor } from './activeEditor';
import { declareFindBar } from './findUi';
import { useToolbarSlot } from './toolbarSlot';

/**
 * Barre de mise en forme du document, sur la coque, au-dessus de la surface de contenu (hors du
 * défilement). **Masquée par défaut** (ADR 0019 §2) : le réglage « Afficher la barre de mise en
 * forme » (`formatBar`, Réglages › Apparence ou palette) la rétablit. Sans elle, chaque commande
 * garde un autre accès : barre flottante de la sélection, menu « / », onglets Insérer et Format,
 * raccourcis, palette. La recherche dans la page s'ouvre au même endroit, barre affichée ou non.
 * Les boutons ne prennent pas le focus à l'éditeur : la sélection reste.
 */

/** Le clic garde la sélection de l'éditeur (comme la barre flottante). */
const keepFocus = (event: { target: EventTarget | null; preventDefault(): void }) => {
  const target = event.target as HTMLElement | null;
  if (!target?.closest('input, textarea')) event.preventDefault();
};

function readFormat(editor: Editor) {
  const f = formatState(editor);
  return {
    style: (f.textStyle ?? '') as TextStyleId | '',
    font: (f.font ?? '') as FontStack | '',
    align: f.align,
    bold: editor.isActive('bold'),
    italic: editor.isActive('italic'),
    underline: editor.isActive('underline'),
    strike: editor.isActive('strike'),
    code: editor.isActive('code'),
    bulletList: editor.isActive('bulletList'),
    orderedList: editor.isActive('orderedList'),
    taskList: editor.isActive('taskList'),
    toggle: editor.isActive('details'),
    quote: editor.isActive('blockquote'),
    canUndo: editor.can().undo(),
    canRedo: editor.can().redo(),
    editable: editor.isEditable,
  };
}
type Format = ReturnType<typeof readFormat>;
const sameFormat = (a: Format | null, b: Format | null) =>
  !!a && !!b && (Object.keys(a) as (keyof Format)[]).every((k) => a[k] === b[k]);

const ALIGN_ICONS: Record<Align, LucideIcon> = {
  left: TextAlignStart,
  center: TextAlignCenter,
  right: TextAlignEnd,
  justify: TextAlignJustify,
};
const ALIGN_SHORTCUTS: Partial<Record<Align, ShortcutName>> = {
  center: 'alignCenter',
  right: 'alignRight',
  justify: 'alignJustify',
};

function Tool({
  icon: Icon,
  label,
  on,
  disabled,
  run,
}: {
  icon: LucideIcon;
  label: string;
  on?: boolean;
  disabled?: boolean;
  run: () => void;
}) {
  return (
    <button
      type="button"
      className="doc-bar-tool"
      title={label}
      aria-label={label}
      aria-pressed={on}
      disabled={disabled}
      onClick={run}
    >
      <Icon size={15} aria-hidden />
    </button>
  );
}

const Sep = () => <span className="doc-bar-sep" aria-hidden />;

/** Toutes les commandes de mise en forme (le détail fin reste dans le panneau Format). */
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
  const withKeys = (label: string, name: ShortcutName) =>
    t('common.withShortcut', { label, keys: shortcutText(name, t) });
  return (
    <div className="doc-bar-format" role="group" aria-label={t('editor.docBar.format')}>
      <Tool
        icon={Undo2}
        label={withKeys(t('editor.docBar.undo'), 'undo')}
        disabled={!f.canUndo}
        run={() => chain().undo().run()}
      />
      <Tool
        icon={Redo2}
        label={withKeys(t('editor.docBar.redo'), 'redo')}
        disabled={!f.canRedo}
        run={() => chain().redo().run()}
      />
      <Sep />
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
      <Select<FontStack | ''>
        className="doc-bar-font"
        aria-label={t('panels.format.font')}
        value={f.font}
        onChange={(font) => setFont(editor, font || null)}
        options={[
          { value: '', label: t('panels.format.fontDefault') },
          ...FONTS.map((font) => ({
            value: font,
            label: t(`appearance.typography.fonts.${font}`),
          })),
        ]}
      />
      <Sep />
      <Tool
        icon={Bold}
        label={withKeys(t('editor.format.bold'), 'bold')}
        on={f.bold}
        run={() => chain().toggleBold().run()}
      />
      <Tool
        icon={Italic}
        label={withKeys(t('editor.format.italic'), 'italic')}
        on={f.italic}
        run={() => chain().toggleItalic().run()}
      />
      <Tool
        icon={Underline}
        label={t('editor.docBar.underline')}
        on={f.underline}
        run={() => chain().toggleUnderline().run()}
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
      <TextColorMenu editor={editor} />
      <span className="doc-bar-link">
        <LinkButton editor={editor} />
      </span>
      <Sep />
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
        icon={ListCollapse}
        label={t('panels.format.toggle')}
        on={f.toggle}
        run={() => !f.toggle && insertToggle(editor)}
      />
      <Tool
        icon={Quote}
        label={t('editor.docBar.quote')}
        on={f.quote}
        run={() => chain().toggleBlockquote().run()}
      />
      <Tool
        icon={Minus}
        label={t('editor.docBar.divider')}
        run={() => chain().setHorizontalRule().run()}
      />
      <Sep />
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
      {(Object.keys(ALIGN_ICONS) as Align[]).map((align) => {
        const label = t(`panels.format.align.${align}`);
        const shortcut = ALIGN_SHORTCUTS[align];
        return (
          <Tool
            key={align}
            icon={ALIGN_ICONS[align]}
            label={shortcut ? withKeys(label, shortcut) : label}
            on={f.align === align}
            run={() => setAlign(editor, align === 'left' ? null : align)}
          />
        );
      })}
      <Sep />
      <Tool icon={Hash} label={t('editor.format.markdown')} run={() => interpretMarkdown(editor)} />
      <Tool
        icon={PanelRightOpen}
        label={t('editor.docBar.insertPanel')}
        run={() => useLayout.getState().show('insert')}
      />
      <Tool
        icon={SlidersHorizontal}
        label={t('editor.docBar.moreFormat')}
        run={() => useLayout.getState().show('format')}
      />
    </div>
  );
}

/** Champ de recherche et de remplacement, sous les outils (ou seul, barre masquée). */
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

export function DocumentToolbar({ editor }: { editor: Editor }) {
  const t = useT();
  const slot = useToolbarSlot((s) => s.element);
  const shown = useThemeStore((s) => s.formatBar);
  const finding = useFindUi((s) => s.editor === editor);
  /*
   * Une fiche ouverte par-dessus le document (vue d'une base dans la page) passe devant son
   * éditeur : la barre, posée sur la coque hors du voile du volet, agirait sinon sur le document
   * resté dessous. Elle reste à sa place, éteinte (`inert` : ni clic, ni clavier), le temps du
   * volet.
   */
  const covered = useActiveEditor((s) => !!s.editor && s.editor !== editor);
  // Cet éditeur a une barre : la recherche peut s'y ouvrir (palette, raccourci).
  useEffect(() => {
    return declareFindBar(editor);
  }, [editor]);
  // Page quittée pendant une recherche : rien ne reste ouvert pour la suivante.
  useEffect(() => {
    return () => {
      if (useFindUi.getState().editor === editor) useFindUi.getState().close();
    };
  }, [editor]);
  // Barre masquée et pas de recherche en cours : l'emplacement reste vide, sans hauteur.
  if (!slot || (!shown && !finding)) return null;
  return createPortal(
    <div
      className="doc-bar"
      role="region"
      aria-label={t(shown ? 'editor.docBar.label' : 'editor.docBar.find')}
      inert={covered}
      onMouseDown={keepFocus}
    >
      {shown && (
        <div className="doc-bar-row doc-bar-main">
          <FormatTools editor={editor} />
          <button
            type="button"
            className="doc-bar-tool"
            title={t('editor.docBar.findTitle', { keys: shortcutText('findInPage', t) })}
            aria-label={t('editor.docBar.find')}
            aria-pressed={finding}
            onClick={() =>
              finding
                ? (useFindUi.getState().close(), closeSearch(editor))
                : useFindUi.getState().open(editor)
            }
          >
            <Search size={15} aria-hidden />
          </button>
        </div>
      )}
      {finding && <FindRow editor={editor} />}
    </div>,
    slot,
  );
}
