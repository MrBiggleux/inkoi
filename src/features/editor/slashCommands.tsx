import { Extension, type Editor, type Range } from "@tiptap/core";
import Suggestion from "@tiptap/suggestion";
import { useJira } from "@/lib/jira";
import { insertColumns, insertTable, insertToggle } from "./blocks";
import { floatingMenu, normalize, type MenuChoice } from "./floatingMenu";
import { createSubpage } from "./pageLinks";

interface SlashItem extends MenuChoice {
  keywords: string[];
  run: (editor: Editor, range: Range) => void;
  /** Commande d'un connecteur : proposée seulement quand il est activé. */
  available?: () => boolean;
}

type Spec = Omit<SlashItem, "key" | "group">;

/** Groupes du menu, dans l'ordre d'affichage. */
const GROUPS: [string, Spec[]][] = [
  [
    "Blocs de base",
    [
      { title: "Texte", hint: "Paragraphe simple", icon: "¶", keywords: ["paragraphe", "text"], run: (e, r) => e.chain().focus().deleteRange(r).setParagraph().run() },
      { title: "Titre 1", hint: "Grand titre de section", icon: "H1", keywords: ["h1", "heading"], run: (e, r) => e.chain().focus().deleteRange(r).setHeading({ level: 1 }).run() },
      { title: "Titre 2", hint: "Titre moyen", icon: "H2", keywords: ["h2", "heading"], run: (e, r) => e.chain().focus().deleteRange(r).setHeading({ level: 2 }).run() },
      { title: "Titre 3", hint: "Petit titre", icon: "H3", keywords: ["h3", "heading"], run: (e, r) => e.chain().focus().deleteRange(r).setHeading({ level: 3 }).run() },
      { title: "Liste à puces", hint: "Liste simple", icon: "•", keywords: ["ul", "bullet", "puce"], run: (e, r) => e.chain().focus().deleteRange(r).toggleBulletList().run() },
      { title: "Liste numérotée", hint: "Liste ordonnée", icon: "1.", keywords: ["ol", "ordered", "numéro"], run: (e, r) => e.chain().focus().deleteRange(r).toggleOrderedList().run() },
      { title: "Tâches", hint: "Liste de cases à cocher", icon: "☑", keywords: ["todo", "task", "checkbox", "tâche"], run: (e, r) => e.chain().focus().deleteRange(r).toggleTaskList().run() },
      { title: "Bloc dépliant", hint: "Contenu masqué sous un titre", icon: "▸", keywords: ["toggle", "depliant", "details", "accordeon", "replier"], run: (e, r) => (e.chain().focus().deleteRange(r).run(), insertToggle(e)) },
      { title: "Titre dépliant 1", hint: "Grand titre qui se replie", icon: "▸1", keywords: ["toggle heading", "titre", "h1", "depliant"], run: (e, r) => (e.chain().focus().deleteRange(r).run(), insertToggle(e, 1)) },
      { title: "Titre dépliant 2", hint: "Titre moyen qui se replie", icon: "▸2", keywords: ["toggle heading", "titre", "h2", "depliant"], run: (e, r) => (e.chain().focus().deleteRange(r).run(), insertToggle(e, 2)) },
      { title: "Titre dépliant 3", hint: "Petit titre qui se replie", icon: "▸3", keywords: ["toggle heading", "titre", "h3", "depliant"], run: (e, r) => (e.chain().focus().deleteRange(r).run(), insertToggle(e, 3)) },
      { title: "Citation", hint: "Mettre en exergue", icon: "❝", keywords: ["quote", "blockquote"], run: (e, r) => e.chain().focus().deleteRange(r).toggleBlockquote().run() },
      { title: "Encadré", hint: "Note, conseil, alerte avec icône", icon: "💡", keywords: ["callout", "encadre", "note", "info", "alerte", "conseil", "attention"], run: (e, r) => e.chain().focus().deleteRange(r).wrapIn("callout").run() },
      { title: "Séparateur", hint: "Ligne horizontale", icon: "—", keywords: ["hr", "divider", "ligne"], run: (e, r) => e.chain().focus().deleteRange(r).setHorizontalRule().run() },
    ],
  ],
  [
    "Pages",
    [
      { title: "Page", hint: "Nouvelle sous-page, ouverte aussitôt", icon: "📄", keywords: ["page", "sous-page", "subpage", "nouvelle page"], run: (e, r) => void createSubpage(e, r) },
      { title: "Lien vers une page", hint: "Mentionner une page (ou tapez [[)", icon: "↗", keywords: ["lien", "page", "mention", "link", "[["], run: (e, r) => e.chain().focus().deleteRange(r).insertContent("[[").run() },
    ],
  ],
  [
    "Médias",
    [
      { title: "Image", hint: "Importer, coller ou glisser une image", icon: "🖼", keywords: ["image", "photo", "picture", "img", "capture"], run: (e, r) => e.chain().focus().deleteRange(r).insertContent({ type: "image", attrs: { src: null } }).run() },
      { title: "Fichier, PDF, audio ou vidéo", hint: "Lecteur intégré selon le type", icon: "📎", keywords: ["fichier", "file", "pdf", "video", "audio", "son", "musique", "piece jointe", "attachment"], run: (e, r) => e.chain().focus().deleteRange(r).insertContent({ type: "attachment" }).run() },
      { title: "Aperçu de lien", hint: "Carte avec titre, image et site", icon: "🔗", keywords: ["lien", "link", "signet", "bookmark", "url", "web", "embed", "youtube"], run: (e, r) => e.chain().focus().deleteRange(r).insertContent({ type: "linkPreview", attrs: { url: "" } }).run() },
    ],
  ],
  [
    "Mise en page",
    [
      { title: "Tableau", hint: "Lignes et colonnes, en-tête", icon: "▦", keywords: ["table", "tableau", "grille", "grid"], run: (e, r) => (e.chain().focus().deleteRange(r).run(), insertTable(e)) },
      { title: "2 colonnes", hint: "Côte à côte, redimensionnables", icon: "◫", keywords: ["colonnes", "columns", "layout", "cote a cote"], run: (e, r) => (e.chain().focus().deleteRange(r).run(), insertColumns(e, 2)) },
      { title: "3 colonnes", hint: "Trois blocs côte à côte", icon: "▥", keywords: ["colonnes", "columns", "layout"], run: (e, r) => (e.chain().focus().deleteRange(r).run(), insertColumns(e, 3)) },
      { title: "4 colonnes", hint: "Quatre blocs côte à côte", icon: "▦", keywords: ["colonnes", "columns", "layout"], run: (e, r) => (e.chain().focus().deleteRange(r).run(), insertColumns(e, 4)) },
    ],
  ],
  [
    "Avancé",
    [
      { title: "Code", hint: "Bloc de code", icon: "</>", keywords: ["code", "pre"], run: (e, r) => e.chain().focus().deleteRange(r).toggleCodeBlock().run() },
      {
        title: "Calcul",
        hint: "Formule calculée en direct, avec aide",
        icon: "=",
        keywords: ["calc", "formule", "math", "somme", "calculer", "calculatrice", "operation", "fonction", "aide"],
        run: (e, r) => e.chain().focus().deleteRange(r).insertContent({ type: "calc", attrs: { expr: "" } }).run(),
      },
    ],
  ],
  [
    "Connecteurs",
    [
      {
        title: "Ticket Jira",
        hint: "Clé, adresse ou recherche dans Jira",
        icon: "J",
        keywords: ["jira", "ticket", "issue", "atlassian", "bug", "story", "tache"],
        run: (e, r) => e.chain().focus().deleteRange(r).insertContent({ type: "jiraIssue", attrs: { reference: "" } }).run(),
        available: () => useJira.getState().enabled,
      },
    ],
  ],
];

export const SLASH_ITEMS: SlashItem[] = GROUPS.flatMap(([group, items]) => items.map((item) => ({ ...item, group, key: item.title })));

/** Commandes correspondant à la saisie (titre ou mot-clé, sans accents ni casse) et disponibles. */
export function filterItems(query: string): SlashItem[] {
  const q = normalize(query);
  return SLASH_ITEMS.filter((item) => (item.available?.() ?? true) && [item.title, ...item.keywords].some((k) => normalize(k).includes(q)));
}

/** Menu « / » pour insérer des blocs, à la Notion / Craft. */
export const SlashCommands = Extension.create({
  name: "slashCommands",

  addProseMirrorPlugins() {
    return [
      Suggestion<SlashItem, SlashItem>({
        editor: this.editor,
        char: "/",
        startOfLine: false,
        // « /titre dépliant 2 », « /2 colonnes » : les espaces font partie de la recherche…
        allowSpaces: true,
        // …tant qu'elle trouve quelque chose ; sinon c'est une phrase ordinaire et le menu se ferme.
        allow: ({ state, range }) => {
          const query = state.doc.textBetween(range.from, range.to).slice(1);
          return !query.includes(" ") || filterItems(query).length > 0;
        },
        items: ({ query }) => filterItems(query),
        command: ({ editor, range, props }) => props.run(editor, range),
        render: floatingMenu<SlashItem>("Aucun bloc"),
      }),
    ];
  },
});
