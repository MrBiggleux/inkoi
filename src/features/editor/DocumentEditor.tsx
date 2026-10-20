import type { JSONContent } from "@tiptap/core";
import Highlight from "@tiptap/extension-highlight";
import { TaskItem, TaskList } from "@tiptap/extension-list";
import { Placeholder } from "@tiptap/extensions";
import { EditorContent, useEditor, useEditorState } from "@tiptap/react";
import { BubbleMenu } from "@tiptap/react/menus";
import StarterKit from "@tiptap/starter-kit";
import { Bold, Code, Highlighter, Italic, Strikethrough } from "lucide-react";
import { AiSelectionMenu } from "@/features/ai/AiSelectionMenu";
import { useDebouncedCallback } from "@/lib/hooks";
import { openExternal } from "@/lib/links";
import type { Page } from "@/lib/types";
import { useWorkspace } from "@/store/workspace";
import { CalcBlock } from "./CalcBlock";
import { LinkPreviewBlock } from "./LinkPreviewBlock";
import { EditorLinkHover, LinkButton } from "./LinkTools";
import { SlashCommands } from "./slashCommands";
import "./editor.css";

const MARKS = [
  { mark: "bold", icon: Bold, title: "Gras" },
  { mark: "italic", icon: Italic, title: "Italique" },
  { mark: "strike", icon: Strikethrough, title: "Barré" },
  { mark: "code", icon: Code, title: "Code" },
  { mark: "highlight", icon: Highlighter, title: "Surligner" },
] as const;

export function DocumentEditor({ page }: { page: Page }) {
  const update = useWorkspace((s) => s.update);
  const save = useDebouncedCallback((content: JSONContent) => void update(page.id, { content }), 600);

  const editor = useEditor({
    extensions: [
      StarterKit.configure({
        // Les liens s'ouvrent par Ctrl/⌘ + clic ou depuis leur carte d'aperçu ; le collage d'une
        // adresse est géré par LinkPreviewBlock (aperçu enrichi dans une ligne vide).
        link: { openOnClick: false, linkOnPaste: false, autolink: true, defaultProtocol: "https", HTMLAttributes: { target: null, rel: "noopener noreferrer" } },
      }),
      Highlight,
      TaskList,
      TaskItem.configure({ nested: true }),
      Placeholder.configure({ placeholder: "Écrivez, ou tapez « / » pour insérer un bloc…" }),
      CalcBlock,
      LinkPreviewBlock,
      SlashCommands,
    ],
    content: (page.content as JSONContent | null) ?? "",
    editorProps: {
      attributes: { class: "prose", spellcheck: "true" },
      handleClick: (_view, _pos, event) => {
        const anchor = (event.target as HTMLElement).closest<HTMLAnchorElement>("a[href]");
        if (!anchor || !(event.ctrlKey || event.metaKey)) return false;
        void openExternal(anchor.href);
        return true;
      },
    },
    onUpdate: ({ editor }) => save(editor.getJSON()),
  });

  // Ne re-rend la barre que lorsque l'état des marques change.
  const active = useEditorState({
    editor,
    selector: ({ editor }) => Object.fromEntries(MARKS.map(({ mark }) => [mark, editor.isActive(mark)])),
  });

  return (
    <>
      <BubbleMenu editor={editor} className="bubble-menu">
        {MARKS.map(({ mark, icon: Icon, title }) => (
          <button
            key={mark}
            title={title}
            className={active[mark] ? "is-active" : ""}
            onClick={() => editor.chain().focus().toggleMark(mark).run()}
          >
            <Icon size={15} />
          </button>
        ))}
        <LinkButton editor={editor} />
        <span className="separator" />
        <AiSelectionMenu editor={editor} />
      </BubbleMenu>
      <EditorContent editor={editor} />
      <EditorLinkHover editor={editor} />
    </>
  );
}
