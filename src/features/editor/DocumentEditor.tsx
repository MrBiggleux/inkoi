import type { JSONContent } from '@tiptap/core';
import { useEffect } from 'react';
import Highlight from '@tiptap/extension-highlight';
import { TaskItem, TaskList } from '@tiptap/extension-list';
import { Color, TextStyle } from '@tiptap/extension-text-style';
import { Placeholder, TrailingNode } from '@tiptap/extensions';
import { EditorContent, useEditor, useEditorState } from '@tiptap/react';
import { BubbleMenu } from '@tiptap/react/menus';
import StarterKit from '@tiptap/starter-kit';
import { Bold, Code, Hash, Highlighter, Italic as ItalicIcon, Strikethrough } from 'lucide-react';
import { NodeSelection } from '@tiptap/pm/state';
import { AiSelectionMenu } from '@/features/ai/AiSelectionMenu';
import { t as translate, useT } from '@/i18n';
import { openExternal } from '@/lib/links';
import type { Page } from '@/lib/types';
import { useAgenda } from '@/store/agenda';
import { usePageSaver } from '@/store/workspace';
import { BlockColor, BlockHandle } from './BlockHandle';
import { Callout, Column, Columns, TableMenu, tableExtensions, toggleExtensions } from './blocks';
import { CalcBlock } from './CalcBlock';
import { CodeBlock } from './codeBlock';
import { DatabaseInline } from './databaseView';
import { PortfolioEmbed } from './portfolioEmbed';
import { DrawingBlock } from './drawing';
import { EmbedBlock } from './embed';
import { EmojiSuggest } from './emoji';
import { mathExtensions } from './math';
import { mentionExtensions } from './mentions';
import { MermaidBlock } from './mermaid';
import { TableOfContents } from './toc';
import { InlineCalc } from './inlineCalc';
import { Italic } from './italic';
import { JiraIssueBlock } from './JiraIssueBlock';
import { JiraBoardBlock, JiraListBlock } from './jiraCollections';
import { ConfluenceListBlock, ConfluencePageBlock } from './confluenceBlocks';
import { LinkPreviewBlock } from './LinkPreviewBlock';
import { interpretMarkdown, markdownExtensions } from './markdown';
import { mediaExtensions } from './media';
import { useActiveEditor } from './activeEditor';
import { DecoratedDocument } from '@/features/decor/decoratedDocument';
import { DocumentDecorations } from '@/features/decor/DocumentDecorations';
import { Backlinks, PageContext, pageLinkExtensions } from './pageLinks';
import { EditorLinkHover, LinkButton } from './LinkTools';
import { SlashCommands } from './slashCommands';
import { TextColorMenu } from './TextColorMenu';
import { useSearchTarget } from '@/store/searchTarget';
import { flashBlock, SearchFlash } from './searchFlash';
import './editor.css';
import './rich.css';

const MARKS = [
  { mark: 'bold', icon: Bold },
  { mark: 'italic', icon: ItalicIcon },
  { mark: 'strike', icon: Strikethrough },
  { mark: 'code', icon: Code },
  { mark: 'highlight', icon: Highlighter },
] as const;

export function DocumentEditor({ page }: { page: Page }) {
  const t = useT();
  const save = usePageSaver<JSONContent>(page, 600, (content) =>
    useAgenda.getState().updateDocument(page.id, content),
  );

  const editor = useEditor({
    extensions: [
      // Document avec ses décorations (#91, attribut du nœud racine).
      DecoratedDocument,
      // Bloc ouvert depuis la recherche, mis en valeur (#5).
      SearchFlash,
      StarterKit.configure({
        document: false,
        italic: false,
        // Les liens s'ouvrent par Ctrl/⌘ + clic ou depuis leur carte d'aperçu ; le collage d'une
        // adresse est géré par LinkPreviewBlock (aperçu enrichi dans une ligne vide).
        dropcursor: { class: 'drop-cursor', width: 2 },
        // Remplacé par le bloc coloré (codeBlock.tsx).
        codeBlock: false,
        link: {
          openOnClick: false,
          linkOnPaste: false,
          autolink: true,
          defaultProtocol: 'https',
          HTMLAttributes: { target: null, rel: 'noopener noreferrer' },
        },
      }),
      // Surlignage multicolore et couleur du texte (menu « A » de la barre de sélection).
      Highlight.configure({ multicolor: true }),
      TextStyle,
      Color,
      TaskList,
      TaskItem.configure({
        nested: true,
        // Lu à chaque rendu de la case : suit la langue de l'interface.
        a11y: {
          checkboxLabel: (node) =>
            node.textContent
              ? translate('editor.taskCheckbox', { text: node.textContent })
              : translate('editor.taskCheckboxEmpty'),
        },
      }),
      // Fonction relue à chaque rendu des décorations : le texte suit la langue courante.
      Placeholder.configure({ placeholder: () => translate('editor.format.placeholder') }),
      // Garde toujours un paragraphe après le dernier bloc (aperçu, calcul…) pour pouvoir continuer à écrire.
      TrailingNode,
      Italic,
      CalcBlock,
      InlineCalc,
      LinkPreviewBlock,
      JiraIssueBlock,
      JiraListBlock,
      JiraBoardBlock,
      ConfluenceListBlock,
      ConfluencePageBlock,
      // Blocs de mise en page et médias (menu « / »).
      ...toggleExtensions,
      Callout,
      Columns,
      Column,
      ...tableExtensions,
      ...mediaExtensions,
      ...pageLinkExtensions,
      PageContext.configure({ pageId: page.id }),
      CodeBlock,
      TableOfContents,
      ...mathExtensions,
      MermaidBlock,
      EmbedBlock,
      DrawingBlock,
      DatabaseInline,
      PortfolioEmbed,
      ...mentionExtensions,
      EmojiSuggest,
      BlockColor,
      ...markdownExtensions,
      SlashCommands,
    ],
    content: (page.content as JSONContent | null) ?? '',
    editorProps: {
      attributes: { class: 'prose', spellcheck: 'true' },
      handleClick: (_view, _pos, event) => {
        const anchor = (event.target as HTMLElement).closest<HTMLAnchorElement>('a[href]');
        if (!anchor || !(event.ctrlKey || event.metaKey)) return false;
        void openExternal(anchor.href);
        return true;
      },
    },
    onUpdate: ({ editor }) => save(editor.getJSON()),
  });
  // Éditeur ouvert, pour le panneau Sommaire (#82).
  useEffect(() => {
    if (!editor) return;
    useActiveEditor.setState({ editor });
    return () => {
      if (useActiveEditor.getState().editor === editor) useActiveEditor.setState({ editor: null });
    };
  }, [editor]);

  // Résultat de recherche (#5) : le bloc trouvé est sélectionné, montré et mis en valeur, une
  // fois la vue de l'éditeur montée (évènement `create` de Tiptap).
  useEffect(() => {
    if (!editor) return;
    const index = useSearchTarget.getState().peek(page.id);
    if (index === null) return;
    let timer = 0;
    const show = () => {
      if (editor.isDestroyed) return;
      useSearchTarget.getState().done();
      if (index >= editor.state.doc.childCount) return;
      let pos = 0;
      for (let i = 0; i < index; i++) pos += editor.state.doc.child(i).nodeSize;
      editor
        .chain()
        .focus(pos + 1)
        .scrollIntoView()
        .run();
      timer = flashBlock(editor.view, pos, pos + editor.state.doc.child(index).nodeSize);
    };
    if (editor.isInitialized) show();
    else editor.on('create', show);
    return () => {
      editor.off('create', show);
      window.clearTimeout(timer);
    };
  }, [editor, page.id]);

  // Ne re-rend la barre que lorsque l'état des marques change.
  const active = useEditorState({
    editor,
    selector: ({ editor }) =>
      Object.fromEntries(MARKS.map(({ mark }) => [mark, editor.isActive(mark)])),
  });

  return (
    <>
      <BubbleMenu
        editor={editor}
        className="bubble-menu"
        shouldShow={({ editor, state, from, to }) => {
          const { selection } = state;
          if (!editor.isEditable || selection.empty || selection instanceof NodeSelection)
            return false;
          // Saisie dans un bloc spécial (calcul, recherche Jira, légende…) : pas de mise en forme.
          const active = document.activeElement;
          if (active && active !== editor.view.dom && editor.view.dom.contains(active))
            return false;
          return editor.view.hasFocus() && state.doc.textBetween(from, to).trim().length > 0;
        }}
      >
        {MARKS.map(({ mark, icon: Icon }) => (
          <button
            key={mark}
            title={t(`editor.format.${mark}`)}
            className={active[mark] ? 'is-active' : ''}
            onClick={() => editor.chain().focus().toggleMark(mark).run()}
          >
            <Icon size={15} />
          </button>
        ))}
        <TextColorMenu editor={editor} />
        <LinkButton editor={editor} />
        <button title={t('editor.format.markdown')} onClick={() => interpretMarkdown(editor)}>
          <Hash size={15} />
        </button>
        <AiSelectionMenu editor={editor} />
      </BubbleMenu>
      <TableMenu editor={editor} />
      {/* La marge gauche fait partie de la zone : la poignée de bloc y reste visible au survol. */}
      <div className="editor-shell">
        <BlockHandle editor={editor} />
        <EditorContent editor={editor} />
        <DocumentDecorations editor={editor} />
      </div>
      <button
        className="editor-tail"
        tabIndex={-1}
        aria-label={t('editor.format.addLineAtEnd')}
        onClick={() => {
          // Comme Notion : un clic sous le texte reprend la dernière ligne vide ou en crée une.
          const last = editor.state.doc.lastChild;
          const chain = editor.chain();
          if (!(last?.type.name === 'paragraph' && last.content.size === 0))
            chain.insertContentAt(editor.state.doc.content.size, { type: 'paragraph' });
          chain.focus('end').run();
          // `focus()` de TipTap attend l'image suivante : on donne le focus tout de suite pour ne perdre aucune frappe.
          editor.view.focus();
        }}
      />
      <EditorLinkHover editor={editor} />
      <Backlinks pageId={page.id} />
    </>
  );
}
