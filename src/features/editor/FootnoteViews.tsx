import { Extension, type AnyExtension, type JSONContent } from '@tiptap/core';
import Document from '@tiptap/extension-document';
import { EditorContent, useEditor, useEditorState, type Editor } from '@tiptap/react';
import StarterKit from '@tiptap/starter-kit';
import { ArrowDownToLine, CornerLeftUp, Trash2 } from 'lucide-react';
import {
  memo,
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  type ReactNode,
  type RefObject,
} from 'react';
import { Popover } from '@/components/Popover';
import { useT } from '@/i18n';
import { shortcutText } from '@/lib/shortcuts';
import { FOOTNOTE, isEmptyFootnote, readFootnote, type InlineJSON } from './footnoteModel';
import {
  footnoteContents,
  footnotePositions,
  openFootnote,
  revealFootnote,
  revealFootnoteEntry,
  useFootnoteEdit,
  type FootnoteTarget,
} from './footnotes';
import { Italic } from './italic';
import { mentionExtensions } from './mentions';
import { currentPageId, PageContext, PageMention } from './pageLinks';

/**
 * Vues des notes de bas de page (L1.1) : la petite fenêtre d'édition d'une note et la liste des
 * notes sous le document, avec liens aller et retour.
 */

// --- Rendu en lecture -----------------------------------------------------------------------

function markWrap(node: InlineJSON, children: ReactNode): ReactNode {
  let out = children;
  for (const mark of node.marks ?? []) {
    if (mark.type === 'bold') out = <strong>{out}</strong>;
    else if (mark.type === 'italic') out = <em>{out}</em>;
    else if (mark.type === 'underline') out = <u>{out}</u>;
    else if (mark.type === 'strike') out = <s>{out}</s>;
    else if (mark.type === 'code') out = <code>{out}</code>;
    else if (mark.type === 'link' && typeof mark.attrs?.href === 'string')
      out = (
        <a href={mark.attrs.href} target="_blank" rel="noopener noreferrer">
          {out}
        </a>
      );
  }
  return out;
}

/** Texte d'une note en lecture : marques, liens et mentions (leur nom). */
export function FootnoteInline({ content }: { content: readonly InlineJSON[] }) {
  return (
    <>
      {content.map((node, i) => {
        let body: ReactNode;
        if (node.type === 'text') body = node.text;
        else if (node.type === 'hardBreak') return <br key={i} />;
        else if (node.type === 'pageMention')
          body = <span className="footnote-mention">{String(node.attrs?.title ?? '')}</span>;
        else if (node.type === 'personMention') body = `@${String(node.attrs?.name ?? '')}`;
        else if (node.type === 'dateMention') body = String(node.attrs?.date ?? '');
        else body = <FootnoteInline content={node.content ?? []} />;
        return <span key={i}>{markWrap(node, body)}</span>;
      })}
    </>
  );
}

// --- Fenêtre d'édition ----------------------------------------------------------------------

/** Évènement « valider la note » envoyé par la petite fenêtre (Entrée, Échap). */
const SUBMIT = 'footnote-submit';

/** Schéma de la petite fenêtre : un seul paragraphe, marques, liens et mentions. */
function noteExtensions(pageId: string | null): AnyExtension[] {
  return [
    Document.extend({ content: 'paragraph' }),
    StarterKit.configure({
      document: false,
      italic: false,
      heading: false,
      blockquote: false,
      bulletList: false,
      orderedList: false,
      listItem: false,
      listKeymap: false,
      codeBlock: false,
      horizontalRule: false,
      dropcursor: false,
      gapcursor: false,
      trailingNode: false,
      link: { openOnClick: false, autolink: true, defaultProtocol: 'https' },
    }),
    Italic,
    PageContext.configure({ pageId }),
    PageMention,
    ...mentionExtensions,
    // Après les suggestions (priorité plus basse) : Entrée choisit d'abord une mention proposée.
    Extension.create({
      name: 'footnoteSubmit',
      priority: 50,
      // Relayé au formulaire par un évènement du DOM : il est seul à savoir enregistrer.
      addKeyboardShortcuts() {
        const submit = () => {
          this.editor.view.dom.dispatchEvent(new Event(SUBMIT, { bubbles: true }));
          return true;
        };
        return { Enter: submit, Escape: submit };
      },
    }),
  ];
}

function NoteForm({
  target,
  number,
  onClose,
  submitRef,
}: {
  target: FootnoteTarget;
  number: number;
  onClose: (content: InlineJSON[] | null) => void;
  /** Enregistrer et fermer : appelé aussi par le popover (clic à côté). */
  submitRef: RefObject<() => void>;
}) {
  const t = useT();
  const { editor: main } = target;
  const editable = main.isEditable;
  const initial = readFootnote(main.state.doc.nodeAt(target.pos)?.attrs);
  const root = useRef<HTMLDivElement>(null);
  const note = useEditor({
    extensions: noteExtensions(currentPageId(main)),
    content: { type: 'doc', content: [{ type: 'paragraph', content: initial as JSONContent[] }] },
    editable,
    autofocus: 'end',
    editorProps: {
      attributes: {
        class: 'footnote-input',
        role: 'textbox',
        'aria-multiline': 'false',
        'aria-label': t('editor.footnote.edit', { n: number }),
      },
    },
  });
  // Astuce React : une ref garde la fonction la plus récente pour le popover et le raccourci
  // (créés une seule fois) ; on l'écrit dans un effet, jamais pendant le rendu.
  useLayoutEffect(() => {
    const submit = () => {
      const paragraph = note.getJSON().content?.[0];
      onClose((paragraph?.content ?? []) as InlineJSON[]);
    };
    submitRef.current = submit;
    // L'évènement remonte de la vue de la petite fenêtre jusqu'à ce conteneur.
    const dom = root.current;
    if (!dom) return;
    dom.addEventListener(SUBMIT, submit);
    return () => dom.removeEventListener(SUBMIT, submit);
  });

  return (
    <div ref={root} className="footnote-editor" data-own-escape>
      <div className="footnote-editor-head">
        <span className="footnote-editor-number">{t('editor.footnote.title', { n: number })}</span>
        <button
          type="button"
          className="icon-btn"
          aria-label={t('editor.footnote.toList')}
          title={t('editor.footnote.toList')}
          onClick={() => {
            submitRef.current();
            revealFootnoteEntry(main, number - 1);
          }}
        >
          <ArrowDownToLine size={14} aria-hidden />
        </button>
        {editable && (
          <button
            type="button"
            className="icon-btn"
            aria-label={t('editor.footnote.remove')}
            title={t('editor.footnote.remove')}
            onClick={() => onClose([])}
          >
            <Trash2 size={14} aria-hidden />
          </button>
        )}
      </div>
      <EditorContent editor={note} />
      {editable && (
        <small className="muted">
          {t('editor.footnote.hint', { keys: shortcutText('footnote', t) })}
        </small>
      )}
    </div>
  );
}

/**
 * Petite fenêtre de la note ouverte, ancrée à son appel. Fermer enregistre (Entrée, Échap, clic
 * à côté) ; une note vide est retirée. La position suit les modifications faites entre-temps
 * (synchronisation, autre fenêtre).
 */
export function FootnoteEditorHost({ editor }: { editor: Editor }) {
  const target = useFootnoteEdit((s) => (s.target?.editor === editor ? s.target : null));
  const pos = useRef(0);
  useEffect(() => {
    if (!target) return;
    pos.current = target.pos;
    const follow = ({
      transaction,
    }: {
      transaction: { mapping: { map: (p: number) => number } };
    }) => {
      pos.current = transaction.mapping.map(pos.current);
    };
    editor.on('transaction', follow);
    return () => {
      editor.off('transaction', follow);
    };
  }, [editor, target]);

  const close = useCallback(
    (content: InlineJSON[] | null) => {
      if (!useFootnoteEdit.getState().target) return;
      useFootnoteEdit.setState({ target: null });
      if (editor.isDestroyed || content === null || !editor.isEditable) return;
      const at = pos.current;
      const node = editor.state.doc.nodeAt(at);
      if (node?.type.name !== FOOTNOTE) return;
      const tr = editor.state.tr;
      if (isEmptyFootnote(content)) tr.delete(at, at + node.nodeSize);
      else tr.setNodeMarkup(at, undefined, { ...node.attrs, content });
      editor.view.dispatch(tr);
      editor.commands.focus();
    },
    [editor],
  );
  const submit = useRef<() => void>(() => close(null));

  if (!target) return null;
  const anchor = editor.view.nodeDOM(target.pos);
  const number = footnotePositions(editor.state).indexOf(target.pos) + 1;
  return (
    <Popover
      anchor={anchor instanceof HTMLElement ? anchor : null}
      onClose={() => submit.current()}
      placement="bottom-start"
      className="footnote-popover"
    >
      <NoteForm
        key={target.pos}
        target={target}
        number={number || 1}
        onClose={close}
        submitRef={submit}
      />
    </Popover>
  );
}

// --- Liste sous le document -----------------------------------------------------------------

const FootnoteEntry = memo(function FootnoteEntry({
  editor,
  index,
  content,
}: {
  editor: Editor;
  index: number;
  content: unknown;
}) {
  const t = useT();
  const nodes = readFootnote({ content });
  const n = index + 1;
  return (
    <li data-footnote-entry={n}>
      <span className="footnote-num">{n}</span>
      <button
        type="button"
        className="footnote-back"
        aria-label={t('editor.footnote.back', { n })}
        title={t('editor.footnote.back', { n })}
        onClick={() => revealFootnote(editor, index)}
      >
        <CornerLeftUp size={13} aria-hidden />
      </button>
      <button
        type="button"
        className="footnote-text"
        onClick={() => {
          const pos = footnotePositions(editor.state)[index];
          if (pos === undefined) return;
          revealFootnote(editor, index);
          openFootnote(editor, pos);
        }}
      >
        {nodes.length ? (
          <FootnoteInline content={nodes} />
        ) : (
          <span className="muted">{t('editor.footnote.empty')}</span>
        )}
      </button>
    </li>
  );
});

/** Notes du document, numérotées dans l'ordre de leurs appels. */
export function FootnoteList({ editor }: { editor: Editor }) {
  const t = useT();
  const notes = useEditorState({ editor, selector: ({ editor: e }) => footnoteContents(e.state) });
  if (!notes?.length) return null;
  return (
    <section className="footnote-list" aria-labelledby="footnote-list-title">
      <h2 id="footnote-list-title">{t('editor.footnote.listTitle')}</h2>
      <ol>
        {notes.map((content, i) => (
          <FootnoteEntry key={i} editor={editor} index={i} content={content} />
        ))}
      </ol>
    </section>
  );
}
