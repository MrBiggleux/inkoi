import { Extension, type Editor, type Range } from '@tiptap/core';
import Suggestion from '@tiptap/suggestion';
import { t } from '@/i18n';
import { useConfluence } from '@/lib/confluence';
import { useJira } from '@/lib/jira';
import { insertColumns, insertTable, insertToggle } from './blocks';
import { floatingMenu, normalize, type MenuChoice } from './floatingMenu';
import { dateMentionContent } from './mentions';
import { createSubpage } from './pageLinks';

interface SlashItem extends MenuChoice {
  keywords: string[];
  run: (editor: Editor, range: Range) => void;
  /** Commande d'un connecteur : proposée seulement quand il est activé. */
  available?: () => boolean;
}

type Spec = Omit<SlashItem, 'key' | 'group'>;

/**
 * Insère un bloc autonome (diagramme, dessin…) suivi d'une ligne vide où placer le curseur :
 * sans elle, le bloc resterait sélectionné et la frappe suivante le remplacerait.
 */
function insertBlock(editor: Editor, range: Range, node: Record<string, unknown>) {
  editor
    .chain()
    .focus()
    .insertContentAt(range, [node, { type: 'paragraph' }])
    .run();
}

/** Groupes du menu, dans l'ordre d'affichage. */
const GROUPS: [string, Spec[]][] = [
  [
    'Blocs de base',
    [
      {
        title: 'Texte',
        hint: 'Paragraphe simple',
        icon: '¶',
        keywords: ['paragraphe', 'text'],
        run: (e, r) => e.chain().focus().deleteRange(r).setParagraph().run(),
      },
      {
        title: 'Titre 1',
        hint: 'Grand titre de section',
        icon: 'H1',
        keywords: ['h1', 'heading'],
        run: (e, r) => e.chain().focus().deleteRange(r).setHeading({ level: 1 }).run(),
      },
      {
        title: 'Titre 2',
        hint: 'Titre moyen',
        icon: 'H2',
        keywords: ['h2', 'heading'],
        run: (e, r) => e.chain().focus().deleteRange(r).setHeading({ level: 2 }).run(),
      },
      {
        title: 'Titre 3',
        hint: 'Petit titre',
        icon: 'H3',
        keywords: ['h3', 'heading'],
        run: (e, r) => e.chain().focus().deleteRange(r).setHeading({ level: 3 }).run(),
      },
      {
        title: 'Liste à puces',
        hint: 'Liste simple',
        icon: '•',
        keywords: ['ul', 'bullet', 'puce'],
        run: (e, r) => e.chain().focus().deleteRange(r).toggleBulletList().run(),
      },
      {
        title: 'Liste numérotée',
        hint: 'Liste ordonnée',
        icon: '1.',
        keywords: ['ol', 'ordered', 'numéro'],
        run: (e, r) => e.chain().focus().deleteRange(r).toggleOrderedList().run(),
      },
      {
        title: 'Tâches',
        hint: 'Liste de cases à cocher',
        icon: '☑',
        keywords: ['todo', 'task', 'checkbox', 'tâche'],
        run: (e, r) => e.chain().focus().deleteRange(r).toggleTaskList().run(),
      },
      {
        title: 'Bloc dépliant',
        hint: 'Contenu masqué sous un titre',
        icon: '▸',
        keywords: ['toggle', 'depliant', 'details', 'accordeon', 'replier'],
        run: (e, r) => (e.chain().focus().deleteRange(r).run(), insertToggle(e)),
      },
      {
        title: 'Titre dépliant 1',
        hint: 'Grand titre qui se replie',
        icon: '▸1',
        keywords: ['toggle heading', 'titre', 'h1', 'depliant'],
        run: (e, r) => (e.chain().focus().deleteRange(r).run(), insertToggle(e, 1)),
      },
      {
        title: 'Titre dépliant 2',
        hint: 'Titre moyen qui se replie',
        icon: '▸2',
        keywords: ['toggle heading', 'titre', 'h2', 'depliant'],
        run: (e, r) => (e.chain().focus().deleteRange(r).run(), insertToggle(e, 2)),
      },
      {
        title: 'Titre dépliant 3',
        hint: 'Petit titre qui se replie',
        icon: '▸3',
        keywords: ['toggle heading', 'titre', 'h3', 'depliant'],
        run: (e, r) => (e.chain().focus().deleteRange(r).run(), insertToggle(e, 3)),
      },
      {
        title: 'Citation',
        hint: 'Mettre en exergue',
        icon: '❝',
        keywords: ['quote', 'blockquote'],
        run: (e, r) => e.chain().focus().deleteRange(r).toggleBlockquote().run(),
      },
      {
        title: 'Encadré',
        hint: 'Note, conseil, alerte avec icône',
        icon: '💡',
        keywords: ['callout', 'encadre', 'note', 'info', 'alerte', 'conseil', 'attention'],
        run: (e, r) => e.chain().focus().deleteRange(r).wrapIn('callout').run(),
      },
      {
        title: 'Séparateur',
        hint: 'Ligne horizontale',
        icon: '—',
        keywords: ['hr', 'divider', 'ligne'],
        run: (e, r) => e.chain().focus().deleteRange(r).setHorizontalRule().run(),
      },
    ],
  ],
  [
    'Pages',
    [
      {
        title: 'Page',
        hint: 'Nouvelle sous-page, ouverte aussitôt',
        icon: '📄',
        keywords: ['page', 'sous-page', 'subpage', 'nouvelle page'],
        run: (e, r) => void createSubpage(e, r),
      },
      {
        title: 'Lien vers une page',
        hint: 'Mentionner une page (ou tapez [[)',
        icon: '↗',
        keywords: ['lien', 'page', 'mention', 'link', '[['],
        run: (e, r) => e.chain().focus().deleteRange(r).insertContent('[[').run(),
      },
    ],
  ],
  [
    'Dates et mentions',
    [
      {
        title: 'Date',
        hint: 'Tapez « demain », « lundi 14h », « 25/12 »…',
        icon: '📅',
        keywords: ['date', 'jour', 'echeance', 'calendrier', '@'],
        run: (e, r) => e.chain().focus().deleteRange(r).insertContent('@').run(),
      },
      {
        title: 'Rappel',
        hint: 'Notification et panneau Tâches',
        icon: '🔔',
        keywords: ['rappel', 'reminder', 'alarme', 'notification', 'echeance', 'tache'],
        run: (e, r) => {
          const tomorrow = new Date(Date.now() + 86_400_000);
          const date = `${tomorrow.getFullYear()}-${String(tomorrow.getMonth() + 1).padStart(2, '0')}-${String(tomorrow.getDate()).padStart(2, '0')}`;
          e.chain()
            .focus()
            .deleteRange(r)
            .insertContent([
              dateMentionContent({ date, time: '09:00' }, '0'),
              { type: 'text', text: ' ' },
            ])
            .run();
        },
      },
      {
        title: 'Mentionner',
        hint: 'Une personne, une page ou une date (@)',
        icon: '@',
        keywords: ['mention', 'personne', 'people', 'arobase', '@'],
        run: (e, r) => e.chain().focus().deleteRange(r).insertContent('@').run(),
      },
      {
        title: 'Emoji',
        hint: 'Tapez « : » puis un nom (:fusée:)',
        icon: '😀',
        keywords: ['emoji', 'smiley', 'emoticone', 'icone'],
        run: (e, r) => e.chain().focus().deleteRange(r).insertContent(':').run(),
      },
    ],
  ],
  [
    'Médias',
    [
      {
        title: 'Image',
        hint: 'Importer, coller ou glisser une image',
        icon: '🖼',
        keywords: ['image', 'photo', 'picture', 'img', 'capture'],
        run: (e, r) =>
          e
            .chain()
            .focus()
            .deleteRange(r)
            .insertContent({ type: 'image', attrs: { src: null } })
            .run(),
      },
      {
        title: 'Fichier, PDF, audio ou vidéo',
        hint: 'Lecteur intégré selon le type',
        icon: '📎',
        keywords: [
          'fichier',
          'file',
          'pdf',
          'video',
          'audio',
          'son',
          'musique',
          'piece jointe',
          'attachment',
        ],
        run: (e, r) => e.chain().focus().deleteRange(r).insertContent({ type: 'attachment' }).run(),
      },
      {
        title: 'Aperçu de lien',
        hint: 'Carte avec titre, image et site',
        icon: '🔗',
        keywords: ['lien', 'link', 'signet', 'bookmark', 'url', 'web'],
        run: (e, r) =>
          e
            .chain()
            .focus()
            .deleteRange(r)
            .insertContent({ type: 'linkPreview', attrs: { url: '' } })
            .run(),
      },
      {
        title: 'Intégration',
        hint: 'YouTube, Vimeo, Figma, Google Maps, CodePen, Spotify…',
        icon: '▣',
        keywords: [
          'integration',
          'embed',
          'iframe',
          'youtube',
          'video',
          'figma',
          'maps',
          'carte',
          'codepen',
          'spotify',
          'lecteur',
        ],
        run: (e, r) => insertBlock(e, r, { type: 'embed' }),
      },
      {
        title: 'Dessin',
        hint: 'Croquis au stylet ou à la souris',
        icon: '✎',
        keywords: ['dessin', 'croquis', 'encre', 'stylet', 'drawing', 'sketch', 'main levee'],
        run: (e, r) => insertBlock(e, r, { type: 'drawing' }),
      },
    ],
  ],
  [
    'Mise en page',
    [
      {
        title: 'Tableau',
        hint: 'Lignes et colonnes, en-tête',
        icon: '▦',
        keywords: ['table', 'tableau', 'grille', 'grid'],
        run: (e, r) => (e.chain().focus().deleteRange(r).run(), insertTable(e)),
      },
      {
        title: '2 colonnes',
        hint: 'Côte à côte, redimensionnables',
        icon: '◫',
        keywords: ['colonnes', 'columns', 'layout', 'cote a cote'],
        run: (e, r) => (e.chain().focus().deleteRange(r).run(), insertColumns(e, 2)),
      },
      {
        title: '3 colonnes',
        hint: 'Trois blocs côte à côte',
        icon: '▥',
        keywords: ['colonnes', 'columns', 'layout'],
        run: (e, r) => (e.chain().focus().deleteRange(r).run(), insertColumns(e, 3)),
      },
      {
        title: '4 colonnes',
        hint: 'Quatre blocs côte à côte',
        icon: '▦',
        keywords: ['colonnes', 'columns', 'layout'],
        run: (e, r) => (e.chain().focus().deleteRange(r).run(), insertColumns(e, 4)),
      },
      {
        title: 'Table des matières',
        hint: 'Titres du document, à jour en direct',
        icon: '☰',
        keywords: ['table des matieres', 'sommaire', 'toc', 'plan', 'titres'],
        run: (e, r) => insertBlock(e, r, { type: 'tableOfContents' }),
      },
    ],
  ],
  [
    'Avancé',
    [
      {
        title: 'Code',
        hint: 'Coloration syntaxique, 30 langages',
        icon: '</>',
        keywords: ['code', 'pre', 'programme', 'syntaxe'],
        run: (e, r) => e.chain().focus().deleteRange(r).toggleCodeBlock().run(),
      },
      {
        title: 'Équation',
        hint: 'Formule LaTeX centrée (ou $$ puis espace)',
        icon: '∑',
        keywords: ['equation', 'math', 'latex', 'katex', 'formule', 'tex'],
        run: (e, r) => insertBlock(e, r, { type: 'mathBlock', attrs: { latex: '' } }),
      },
      {
        title: 'Équation en ligne',
        hint: 'Dans le texte (ou $x^2$)',
        icon: '√',
        keywords: ['equation', 'math', 'latex', 'inline', 'formule'],
        run: (e, r) =>
          e
            .chain()
            .focus()
            .deleteRange(r)
            .insertContent({ type: 'mathInline', attrs: { latex: '' } })
            .run(),
      },
      {
        title: 'Diagramme Mermaid',
        hint: 'Organigramme, séquence, Gantt… en direct',
        icon: '⎇',
        keywords: [
          'mermaid',
          'diagramme',
          'schema',
          'graphe',
          'flowchart',
          'gantt',
          'sequence',
          'organigramme',
        ],
        run: (e, r) => insertBlock(e, r, { type: 'mermaid', attrs: { code: '' } }),
      },
      {
        title: 'Calcul',
        hint: 'Formule calculée en direct, avec aide',
        icon: '=',
        keywords: [
          'calc',
          'formule',
          'math',
          'somme',
          'calculer',
          'calculatrice',
          'operation',
          'fonction',
          'aide',
        ],
        run: (e, r) =>
          e
            .chain()
            .focus()
            .deleteRange(r)
            .insertContent({ type: 'calc', attrs: { expr: '' } })
            .run(),
      },
    ],
  ],
  [
    'Médias',
    [
      {
        // Textes traduits (le reste du menu le sera par #64), lus au chargement du module.
        title: t('portfolio.slash.title'),
        hint: t('portfolio.slash.hint'),
        icon: '▦',
        keywords: [
          'portfolio',
          'galerie',
          'gallery',
          'images',
          'vidéos',
          'videos',
          'médias',
          'media',
          'liens',
        ],
        run: (e, r) => insertBlock(e, r, { type: 'portfolioView' }),
      },
    ],
  ],
  [
    'Bases de données',
    [
      {
        title: 'Vue de base',
        hint: 'Une base existante, dans ce document',
        icon: '▤',
        keywords: ['base', 'database', 'vue', 'tableau', 'table', 'bdd'],
        run: (e, r) => insertBlock(e, r, { type: 'databaseView' }),
      },
      {
        title: 'Kanban de base',
        hint: 'Une base en colonnes, dans ce document',
        icon: '▥',
        keywords: ['kanban', 'board', 'base', 'colonnes', 'tableau'],
        run: (e, r) => insertBlock(e, r, { type: 'databaseView', attrs: { prefer: 'board' } }),
      },
      {
        title: 'Calendrier de base',
        hint: "Les dates d'une base, dans ce document",
        icon: '🗓',
        keywords: ['calendrier', 'calendar', 'base', 'agenda'],
        run: (e, r) => insertBlock(e, r, { type: 'databaseView', attrs: { prefer: 'calendar' } }),
      },
    ],
  ],
  [
    'Connecteurs',
    [
      {
        title: 'Ticket Jira',
        hint: 'Clé, adresse ou recherche dans Jira',
        icon: 'J',
        keywords: ['jira', 'ticket', 'issue', 'atlassian', 'bug', 'story', 'tache'],
        run: (e, r) =>
          e
            .chain()
            .focus()
            .deleteRange(r)
            .insertContent({ type: 'jiraIssue', attrs: { reference: '' } })
            .run(),
        available: () => useJira.getState().enabled,
      },
      {
        title: 'Liste Jira',
        hint: "Tickets d'un filtre enregistré ou d'une requête JQL",
        icon: 'J',
        keywords: ['jira', 'liste', 'filtre', 'jql', 'requete', 'tickets'],
        run: (e, r) => e.chain().focus().deleteRange(r).insertContent({ type: 'jiraList' }).run(),
        available: () => useJira.getState().enabled,
      },
      {
        title: 'Mes tickets Jira',
        hint: 'Tickets qui me sont assignés, non terminés',
        icon: 'J',
        keywords: ['jira', 'mes', 'assignes', 'tickets', 'moi'],
        run: (e, r) =>
          e
            .chain()
            .focus()
            .deleteRange(r)
            .insertContent({ type: 'jiraList', attrs: { source: { kind: 'mine' } } })
            .run(),
        available: () => useJira.getState().enabled,
      },
      {
        title: 'Tableau Jira',
        hint: "Tableau Scrum ou Kanban d'un projet",
        icon: 'J',
        keywords: ['jira', 'tableau', 'board', 'scrum', 'kanban', 'sprint'],
        run: (e, r) => e.chain().focus().deleteRange(r).insertContent({ type: 'jiraBoard' }).run(),
        available: () => useJira.getState().enabled,
      },
      {
        title: 'Pages Confluence favorites',
        hint: 'Mes pages marquées d’une étoile dans Confluence',
        icon: 'C',
        keywords: ['confluence', 'pages', 'favorites', 'favoris', 'starred', 'etoile', 'wiki'],
        run: (e, r) =>
          e
            .chain()
            .focus()
            .deleteRange(r)
            .insertContent({ type: 'confluenceList', attrs: { kind: 'favourites' } })
            .run(),
        available: () => useConfluence.getState().enabled,
      },
      {
        title: 'Pages Confluence suivies',
        hint: 'Pages que je suis (« Watched ») dans Confluence',
        icon: 'C',
        keywords: ['confluence', 'pages', 'suivies', 'watched', 'observer', 'wiki'],
        run: (e, r) =>
          e
            .chain()
            .focus()
            .deleteRange(r)
            .insertContent({ type: 'confluenceList', attrs: { kind: 'watched' } })
            .run(),
        available: () => useConfluence.getState().enabled,
      },
    ],
  ],
];

export const SLASH_ITEMS: SlashItem[] = GROUPS.flatMap(([group, items]) =>
  items.map((item) => ({ ...item, group, key: item.title })),
);

/** Commandes correspondant à la saisie (titre ou mot-clé, sans accents ni casse) et disponibles. */
export function filterItems(query: string): SlashItem[] {
  const q = normalize(query);
  return SLASH_ITEMS.filter(
    (item) =>
      (item.available?.() ?? true) &&
      [item.title, ...item.keywords].some((k) => normalize(k).includes(q)),
  );
}

/** Menu « / » pour insérer des blocs, à la Notion / Craft. */
export const SlashCommands = Extension.create({
  name: 'slashCommands',

  addProseMirrorPlugins() {
    return [
      Suggestion<SlashItem, SlashItem>({
        editor: this.editor,
        char: '/',
        startOfLine: false,
        // « /titre dépliant 2 », « /2 colonnes » : les espaces font partie de la recherche…
        allowSpaces: true,
        // …tant qu'elle trouve quelque chose ; sinon c'est une phrase ordinaire et le menu se ferme.
        allow: ({ state, range }) => {
          const query = state.doc.textBetween(range.from, range.to).slice(1);
          return !query.includes(' ') || filterItems(query).length > 0;
        },
        items: ({ query }) => filterItems(query),
        command: ({ editor, range, props }) => props.run(editor, range),
        render: floatingMenu<SlashItem>('Aucun bloc'),
      }),
    ];
  },
});
