import { Extension, type Editor, type Range } from "@tiptap/core";
import { ReactRenderer } from "@tiptap/react";
import Suggestion, { type SuggestionKeyDownProps, type SuggestionProps } from "@tiptap/suggestion";
import { useEffect, useImperativeHandle, useRef, useState, type Ref } from "react";

interface SlashItem {
  title: string;
  hint: string;
  icon: string;
  keywords: string[];
  run: (editor: Editor, range: Range) => void;
}

const ITEMS: SlashItem[] = [
  { title: "Texte", hint: "Paragraphe simple", icon: "¶", keywords: ["paragraphe", "text"], run: (e, r) => e.chain().focus().deleteRange(r).setParagraph().run() },
  { title: "Titre 1", hint: "Grand titre de section", icon: "H1", keywords: ["h1", "heading"], run: (e, r) => e.chain().focus().deleteRange(r).setHeading({ level: 1 }).run() },
  { title: "Titre 2", hint: "Titre moyen", icon: "H2", keywords: ["h2", "heading"], run: (e, r) => e.chain().focus().deleteRange(r).setHeading({ level: 2 }).run() },
  { title: "Titre 3", hint: "Petit titre", icon: "H3", keywords: ["h3", "heading"], run: (e, r) => e.chain().focus().deleteRange(r).setHeading({ level: 3 }).run() },
  { title: "Liste à puces", hint: "Liste simple", icon: "•", keywords: ["ul", "bullet", "puce"], run: (e, r) => e.chain().focus().deleteRange(r).toggleBulletList().run() },
  { title: "Liste numérotée", hint: "Liste ordonnée", icon: "1.", keywords: ["ol", "ordered", "numéro"], run: (e, r) => e.chain().focus().deleteRange(r).toggleOrderedList().run() },
  { title: "Tâches", hint: "Liste de cases à cocher", icon: "☑", keywords: ["todo", "task", "checkbox", "tâche"], run: (e, r) => e.chain().focus().deleteRange(r).toggleTaskList().run() },
  { title: "Citation", hint: "Mettre en exergue", icon: "❝", keywords: ["quote", "blockquote"], run: (e, r) => e.chain().focus().deleteRange(r).toggleBlockquote().run() },
  { title: "Code", hint: "Bloc de code", icon: "</>", keywords: ["code", "pre"], run: (e, r) => e.chain().focus().deleteRange(r).toggleCodeBlock().run() },
  { title: "Séparateur", hint: "Ligne horizontale", icon: "—", keywords: ["hr", "divider", "ligne"], run: (e, r) => e.chain().focus().deleteRange(r).setHorizontalRule().run() },
  {
    title: "Aperçu de lien",
    hint: "Carte avec titre, image et site",
    icon: "🔗",
    keywords: ["lien", "link", "signet", "bookmark", "url", "web", "embed", "video", "youtube"],
    run: (e, r) => e.chain().focus().deleteRange(r).insertContent({ type: "linkPreview", attrs: { url: "" } }).run(),
  },
  {
    title: "Ticket Jira",
    hint: "Clé, adresse ou recherche dans Jira",
    icon: "J",
    keywords: ["jira", "ticket", "issue", "atlassian", "bug", "story", "tache"],
    run: (e, r) => e.chain().focus().deleteRange(r).insertContent({ type: "jiraIssue", attrs: { reference: "" } }).run(),
  },
  {
    title: "Calcul",
    hint: "Formule calculée en direct, avec aide",
    icon: "=",
    keywords: ["calc", "formule", "math", "somme", "calculer", "calculatrice", "operation", "fonction", "aide"],
    run: (e, r) => e.chain().focus().deleteRange(r).insertContent({ type: "calc", attrs: { expr: "" } }).run(),
  },
];

/** Compare sans tenir compte de la casse ni des accents. */
const normalize = (s: string) => s.normalize("NFD").replace(/\p{Diacritic}/gu, "").toLowerCase();

function filterItems(query: string): SlashItem[] {
  const q = normalize(query);
  return ITEMS.filter((item) => [item.title, ...item.keywords].some((k) => normalize(k).includes(q)));
}

interface MenuHandle {
  onKeyDown: (props: SuggestionKeyDownProps) => boolean;
}

interface MenuProps extends SuggestionProps<SlashItem, SlashItem> {
  ref?: Ref<MenuHandle>;
}

// React 19 : `ref` est une prop comme les autres, plus besoin de forwardRef.
function SlashMenu({ items, command, ref }: MenuProps) {
  const [selected, setSelected] = useState(0);
  const list = useRef<HTMLDivElement>(null);
  useEffect(() => setSelected(0), [items]);
  // Au clavier, l'élément choisi reste visible même si la liste défile.
  useEffect(() => {
    list.current?.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: "nearest" });
  }, [selected]);

  useImperativeHandle(ref, () => ({
    onKeyDown: ({ event }) => {
      if (items.length === 0) return false;
      if (event.key === "ArrowDown") setSelected((i) => (i + 1) % items.length);
      else if (event.key === "ArrowUp") setSelected((i) => (i - 1 + items.length) % items.length);
      else if (event.key === "Enter") command(items[selected]);
      else return false;
      return true;
    },
  }));

  if (items.length === 0) return <div className="slash-menu slash-empty">Aucun bloc</div>;
  return (
    <div ref={list} className="slash-menu" role="listbox">
      {items.map((item, index) => (
        <button
          key={item.title}
          role="option"
          aria-selected={index === selected}
          className={index === selected ? "is-selected" : ""}
          onMouseEnter={() => setSelected(index)}
          onMouseDown={(e) => {
            e.preventDefault();
            command(item);
          }}
        >
          <span className="slash-icon">{item.icon}</span>
          <span>
            <strong>{item.title}</strong>
            <small>{item.hint}</small>
          </span>
        </button>
      ))}
    </div>
  );
}

const GAP = 6;
const MARGIN = 8;
const MAX_HEIGHT = 340;

/**
 * Place le menu sous le curseur, ou au-dessus quand la place manque (bas de page) ;
 * sa hauteur est bornée à l'espace disponible pour que rien ne sorte de l'écran.
 */
function place(element: HTMLElement, rect: DOMRect | null | undefined) {
  if (!rect) return;
  const menu = element.firstElementChild as HTMLElement | null;
  if (!menu) return;
  const below = window.innerHeight - rect.bottom - GAP - MARGIN;
  const above = rect.top - GAP - MARGIN;
  menu.style.maxHeight = "";
  const natural = Math.min(menu.scrollHeight, MAX_HEIGHT);
  const showBelow = natural <= below || below >= above;
  const height = Math.min(natural, showBelow ? below : above);
  menu.style.maxHeight = `${height}px`;
  element.style.top = `${showBelow ? rect.bottom + GAP : rect.top - GAP - height}px`;
  element.style.left = `${Math.max(MARGIN, Math.min(rect.left, window.innerWidth - menu.offsetWidth - MARGIN))}px`;
  element.style.visibility = "";
}

/** Après le rendu React (contenu et donc hauteur à jour). */
const placeSoon = (element: HTMLElement, rect: DOMRect | null | undefined) => requestAnimationFrame(() => place(element, rect));

/** Menu « / » pour insérer des blocs, à la Notion / Craft. */
export const SlashCommands = Extension.create({
  name: "slashCommands",

  addProseMirrorPlugins() {
    return [
      Suggestion<SlashItem, SlashItem>({
        editor: this.editor,
        char: "/",
        startOfLine: false,
        items: ({ query }) => filterItems(query),
        command: ({ editor, range, props }) => props.run(editor, range),
        render: () => {
          let renderer: ReactRenderer<MenuHandle, MenuProps> | undefined;
          return {
            onStart(props) {
              renderer = new ReactRenderer(SlashMenu, { props, editor: props.editor });
              renderer.element.classList.add("slash-anchor");
              // Masqué jusqu'à son placement, mesuré après le premier rendu.
              renderer.element.style.visibility = "hidden";
              document.body.append(renderer.element);
              placeSoon(renderer.element, props.clientRect?.());
            },
            onUpdate(props) {
              renderer?.updateProps(props);
              if (renderer) placeSoon(renderer.element, props.clientRect?.());
            },
            onKeyDown(props) {
              if (props.event.key === "Escape") {
                renderer?.destroy();
                renderer?.element.remove();
                renderer = undefined;
                return true;
              }
              return renderer?.ref?.onKeyDown(props) ?? false;
            },
            onExit() {
              renderer?.destroy();
              renderer?.element.remove();
              renderer = undefined;
            },
          };
        },
      }),
    ];
  },
});
