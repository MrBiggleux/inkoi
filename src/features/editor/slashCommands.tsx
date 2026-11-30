import { Extension, type Editor, type Range } from '@tiptap/core';
import { useGitHub } from '@/lib/github';
import Suggestion from '@tiptap/suggestion';
import { useDecor } from '@/store/decor';
import { t, type Messages } from '@/i18n';
import { useConfluence } from '@/lib/confluence';
import { useJira } from '@/lib/jira';
import { ConnectorMark } from '@/features/connectors/ConnectorMark';
import { insertColumns, insertToggle } from './blocks';
import { floatingMenu, normalize, type MenuChoice } from './floatingMenu';
import { dateMentionContent } from './mentions';
import type { DividerVariant } from './pageLayout';
import { openSpecialChars } from './specialChars';
import { useTableGrid } from './tableGridStore';
import { createSubpage } from './pageLinks';
import { presetAttrs } from './callouts';
import { ingredientsNode, stepsNode } from '@/features/recipes/RecipeBlocks';
import { trackerNode } from '@/features/journal/trackers';
import { useAi, useAiPrompt } from '@/store/ai';
import { recentSlashIds, recordSlashUse, withRecents } from './slashRecents';

/** Identifiant d'une commande : ses textes sont sous `editor.slash.items.<id>`. */
export type SlashId = keyof Messages['editor']['slash']['items'];
type SlashGroup = keyof Messages['editor']['slash']['groups'];

interface SlashItem extends MenuChoice {
  keywords: string[];
  /**
   * `origin` : menu « / » (la plage est le « / » tapé et sa saisie) ou onglet Insérer (la plage est
   * la sélection, ou une ligne vide préparée pour l'élément).
   */
  run: (editor: Editor, range: Range, origin?: 'slash' | 'panel') => void;
  /** Commande d'un connecteur : proposée seulement quand il est activé. */
  available?: () => boolean;
  /** Élément en ligne (note…) : inséré au curseur, pas dans une nouvelle ligne. */
  inline?: boolean;
}

/** Commande sans ses textes, traduits à l'affichage (la langue peut changer en cours de route). */
interface Spec {
  id: SlashId;
  icon: SlashItem['icon'];
  keywords: string[];
  run: SlashItem['run'];
  available?: SlashItem['available'];
  inline?: boolean;
}

/** Titre traduit d'une commande (aussi repris par les transformations de blocs). */
export const slashTitle = (id: SlashId) => t(`editor.slash.items.${id}.title`);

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

/** Séparateur d'un style donné (#316), suivi d'une ligne vide comme le séparateur ordinaire. */
function insertDivider(editor: Editor, range: Range, variant: DividerVariant) {
  editor
    .chain()
    .focus()
    .insertContentAt(range, [{ type: 'horizontalRule', attrs: { variant } }, { type: 'paragraph' }])
    .run();
}

/** Groupes du menu, dans l'ordre d'affichage. */
const GROUPS: [SlashGroup, Spec[]][] = [
  [
    'basic',
    [
      {
        id: 'text',
        icon: '¶',
        keywords: ['paragraphe', 'text', 'paragraph'],
        run: (e, r) => e.chain().focus().deleteRange(r).setParagraph().run(),
      },
      {
        id: 'heading1',
        icon: 'H1',
        keywords: ['h1', 'heading'],
        run: (e, r) => e.chain().focus().deleteRange(r).setHeading({ level: 1 }).run(),
      },
      {
        id: 'heading2',
        icon: 'H2',
        keywords: ['h2', 'heading'],
        run: (e, r) => e.chain().focus().deleteRange(r).setHeading({ level: 2 }).run(),
      },
      {
        id: 'heading3',
        icon: 'H3',
        keywords: ['h3', 'heading'],
        run: (e, r) => e.chain().focus().deleteRange(r).setHeading({ level: 3 }).run(),
      },
      {
        id: 'bulletList',
        icon: '•',
        keywords: ['ul', 'bullet', 'puce'],
        run: (e, r) => e.chain().focus().deleteRange(r).toggleBulletList().run(),
      },
      {
        id: 'orderedList',
        icon: '1.',
        keywords: ['ol', 'ordered', 'numéro', 'numbered'],
        run: (e, r) => e.chain().focus().deleteRange(r).toggleOrderedList().run(),
      },
      {
        id: 'taskList',
        icon: '☑',
        keywords: ['todo', 'task', 'checkbox', 'tâche'],
        run: (e, r) => e.chain().focus().deleteRange(r).toggleTaskList().run(),
      },
      // Bullet journal (#113) : tâche, événement, note.
      {
        id: 'bulletTask',
        icon: '•',
        keywords: ['bullet journal', 'bujo', 'tache', 'task', 'puce'],
        run: (e, r) => e.chain().focus().deleteRange(r).setBulletKind('task').run(),
      },
      {
        id: 'bulletEvent',
        icon: '○',
        keywords: ['bullet journal', 'bujo', 'evenement', 'event'],
        run: (e, r) => e.chain().focus().deleteRange(r).setBulletKind('event').run(),
      },
      {
        id: 'bulletNote',
        icon: '–',
        keywords: ['bullet journal', 'bujo', 'note'],
        run: (e, r) => e.chain().focus().deleteRange(r).setBulletKind('note').run(),
      },
      // Grilles de suivi du bullet journal (#115) : habitudes, humeur, lecture.
      // Recettes (D7.5) : ingrédients recalculés selon les personnes, étapes minutées.
      {
        id: 'ingredients',
        icon: '🧂',
        keywords: ['ingredients', 'recette', 'recipe', 'cuisine', 'sastojci', 'recept', 'portions'],
        run: (e, r) => insertBlock(e, r, ingredientsNode()),
      },
      {
        id: 'steps',
        icon: '⏲',
        keywords: ['etapes', 'steps', 'recette', 'recipe', 'minuteur', 'timer', 'koraci', 'tajmer'],
        run: (e, r) => insertBlock(e, r, stepsNode()),
      },
      {
        id: 'trackerHabit',
        icon: '▦',
        keywords: ['suivi', 'habitude', 'habit', 'tracker', 'bujo', 'routine', 'grille'],
        run: (e, r) => insertBlock(e, r, trackerNode('habit')),
      },
      {
        id: 'trackerMood',
        icon: '☺',
        keywords: ['suivi', 'humeur', 'mood', 'tracker', 'bujo', 'emotion'],
        run: (e, r) => insertBlock(e, r, trackerNode('mood')),
      },
      {
        id: 'trackerReading',
        icon: '📖',
        keywords: ['suivi', 'lecture', 'livre', 'reading', 'book', 'tracker', 'bujo'],
        run: (e, r) => insertBlock(e, r, trackerNode('reading')),
      },
      {
        id: 'toggle',
        icon: '▸',
        keywords: ['toggle', 'depliant', 'details', 'accordeon', 'replier'],
        run: (e, r) => (e.chain().focus().deleteRange(r).run(), insertToggle(e)),
      },
      {
        id: 'toggleHeading1',
        icon: '▸1',
        keywords: ['toggle heading', 'titre', 'h1', 'depliant'],
        run: (e, r) => (e.chain().focus().deleteRange(r).run(), insertToggle(e, 1)),
      },
      {
        id: 'toggleHeading2',
        icon: '▸2',
        keywords: ['toggle heading', 'titre', 'h2', 'depliant'],
        run: (e, r) => (e.chain().focus().deleteRange(r).run(), insertToggle(e, 2)),
      },
      {
        id: 'toggleHeading3',
        icon: '▸3',
        keywords: ['toggle heading', 'titre', 'h3', 'depliant'],
        run: (e, r) => (e.chain().focus().deleteRange(r).run(), insertToggle(e, 3)),
      },
      {
        id: 'quote',
        icon: '❝',
        keywords: ['quote', 'blockquote'],
        run: (e, r) => e.chain().focus().deleteRange(r).toggleBlockquote().run(),
      },
      {
        id: 'callout',
        icon: '💡',
        keywords: ['callout', 'encadre', 'note', 'info', 'alerte', 'conseil', 'attention'],
        run: (e, r) => e.chain().focus().deleteRange(r).wrapIn('callout').run(),
      },
      // Modèles d'encadré (`callouts.ts`) : « /info », « /astuce »… comme dans Craft.
      ...(
        [
          ['calloutInfo', 'info', ['info', 'information', 'informacija']],
          ['calloutTip', 'tip', ['astuce', 'conseil', 'tip', 'savet']],
          ['calloutWarning', 'warning', ['avertissement', 'attention', 'warning', 'upozorenje']],
          ['calloutDanger', 'danger', ['danger', 'erreur', 'risque', 'opasnost']],
          ['calloutSuccess', 'success', ['succes', 'reussi', 'success', 'uspeh']],
        ] as const
      ).map(([id, preset, keywords]): Spec => ({
        id,
        icon: presetAttrs(preset).emoji,
        keywords: [...keywords],
        run: (e, r) =>
          e.chain().focus().deleteRange(r).wrapIn('callout', presetAttrs(preset)).run(),
      })),
      {
        id: 'divider',
        icon: '—',
        keywords: ['hr', 'divider', 'ligne'],
        run: (e, r) => e.chain().focus().deleteRange(r).setHorizontalRule().run(),
      },
      ...(
        [
          ['dividerThin', 'thin', '─', ['fine', 'thin', 'tanka']],
          ['dividerThick', 'thick', '━', ['epaisse', 'thick', 'debela']],
          ['dividerDashed', 'dashed', '┄', ['pointilles', 'dashed', 'isprekidana']],
          ['dividerDots', 'dots', '⋯', ['points', 'dots', 'tacke']],
        ] as const
      ).map(([id, variant, icon, words]): Spec => ({
        id,
        icon,
        keywords: ['hr', 'divider', 'ligne', 'separateur', ...words],
        run: (e, r) => insertDivider(e, r, variant),
      })),
    ],
  ],
  [
    'pages',
    [
      {
        id: 'page',
        icon: '📄',
        keywords: ['page', 'sous-page', 'subpage', 'nouvelle page'],
        run: (e, r) => void createSubpage(e, r),
      },
      {
        id: 'pageLink',
        icon: '↗',
        keywords: ['lien', 'page', 'mention', 'link', '[['],
        run: (e, r) => e.chain().focus().deleteRange(r).insertContent('[[').run(),
      },
      {
        id: 'blockRef',
        icon: '❝',
        keywords: ['citation', 'citer', 'bloc', 'reference', 'quote', 'cite', 'block', '^'],
        run: (e, r) => insertBlock(e, r, { type: 'blockRef', attrs: { mode: 'quote' } }),
      },
      {
        id: 'syncedBlock',
        icon: '🔁',
        keywords: ['synchronise', 'synced', 'bloc', 'transclusion', 'embed', 'reutiliser', 'reuse'],
        run: (e, r) => insertBlock(e, r, { type: 'blockRef', attrs: { mode: 'synced' } }),
      },
    ],
  ],
  [
    'dates',
    [
      {
        id: 'date',
        icon: '📅',
        keywords: ['date', 'jour', 'echeance', 'calendrier', 'due', 'calendar', '@'],
        run: (e, r) => e.chain().focus().deleteRange(r).insertContent('@').run(),
      },
      {
        id: 'reminder',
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
        id: 'mention',
        icon: '@',
        keywords: ['mention', 'personne', 'people', 'arobase', '@'],
        run: (e, r) => e.chain().focus().deleteRange(r).insertContent('@').run(),
      },
      {
        id: 'emoji',
        icon: '😀',
        keywords: ['emoji', 'smiley', 'emoticone', 'icone'],
        run: (e, r) => e.chain().focus().deleteRange(r).insertContent(':').run(),
      },
      {
        // Caractères spéciaux : la fenêtre insère au curseur, là où était le « / ».
        id: 'specialChars',
        icon: 'Ω',
        keywords: [
          'caractere',
          'special',
          'symbole',
          'symbol',
          'character',
          'insecable',
          'tiret',
          'guillemet',
          'fleche',
          'znak',
          'simbol',
        ],
        inline: true,
        // Seul le « / » tapé part d'avance : depuis l'onglet Insérer, la plage est la sélection,
        // qui ne disparaît que si un caractère est choisi (il la remplace).
        run: (e, r, origin = 'slash') => {
          if (origin === 'slash') e.chain().focus().deleteRange(r).run();
          else e.commands.focus();
          openSpecialChars(e);
        },
      },
    ],
  ],
  [
    'media',
    [
      {
        id: 'image',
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
        id: 'decoration',
        icon: '🌸',
        keywords: [
          'autocollant',
          'sticker',
          'washi',
          'tampon',
          'stamp',
          'decoration',
          'ukras',
          'nalepnica',
        ],
        run: (e, r) => {
          e.chain().focus().deleteRange(r).run();
          useDecor.getState().openPicker();
        },
      },
      {
        id: 'file',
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
        id: 'fileBox',
        icon: '🗂',
        keywords: [
          'fichiers',
          'files',
          'encart',
          'depot',
          'upload',
          'charger',
          'documents',
          'pieces jointes',
          'attachments',
          'fajlovi',
        ],
        run: (e, r) => insertBlock(e, r, { type: 'fileBox' }),
      },
      {
        id: 'linkPreview',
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
        id: 'embed',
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
        id: 'drawing',
        icon: '✎',
        keywords: ['dessin', 'croquis', 'encre', 'stylet', 'drawing', 'sketch', 'main levee'],
        run: (e, r) => insertBlock(e, r, { type: 'drawing' }),
      },
      {
        id: 'portfolio',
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
          'links',
        ],
        run: (e, r) => insertBlock(e, r, { type: 'portfolioView' }),
      },
      {
        id: 'sheetChart',
        icon: '📊',
        keywords: ['graphique', 'chart', 'tableur', 'spreadsheet', 'excel', 'courbe', 'barres'],
        run: (e, r) => insertBlock(e, r, { type: 'sheetChart' }),
      },
    ],
  ],
  [
    'layout',
    [
      {
        id: 'table',
        icon: '▦',
        keywords: ['table', 'tableau', 'grille', 'grid'],
        // Grille au curseur pour choisir la taille (#316) ; le tableau vient de `TableGridHost`.
        run: (e, r) => {
          e.chain().focus().deleteRange(r).run();
          const at = e.view.coordsAtPos(r.from);
          useTableGrid.getState().open({ left: at.left, top: at.bottom + 6 });
        },
      },
      {
        id: 'columns2',
        icon: '◫',
        keywords: ['colonnes', 'columns', 'layout', 'cote a cote'],
        run: (e, r) => (e.chain().focus().deleteRange(r).run(), insertColumns(e, 2)),
      },
      {
        id: 'columns3',
        icon: '▥',
        keywords: ['colonnes', 'columns', 'layout'],
        run: (e, r) => (e.chain().focus().deleteRange(r).run(), insertColumns(e, 3)),
      },
      {
        id: 'columns4',
        icon: '▦',
        keywords: ['colonnes', 'columns', 'layout'],
        run: (e, r) => (e.chain().focus().deleteRange(r).run(), insertColumns(e, 4)),
      },
      {
        id: 'toc',
        icon: '☰',
        keywords: [
          'table des matieres',
          'sommaire',
          'toc',
          'plan',
          'titres',
          'contents',
          'outline',
        ],
        run: (e, r) => insertBlock(e, r, { type: 'tableOfContents' }),
      },
      {
        id: 'pageTree',
        icon: '🗂',
        keywords: [
          'sommaire des pages',
          'sous-pages',
          'arborescence',
          'pages',
          'index',
          'page tree',
          'subpages',
          'sitemap',
          'podstranice',
        ],
        run: (e, r) => insertBlock(e, r, { type: 'pageTree' }),
      },
      {
        id: 'pageBreak',
        icon: '⤓',
        keywords: ['saut', 'page', 'break', 'impression', 'print', 'prelom'],
        run: (e, r) => e.chain().focus().deleteRange(r).setPageBreak().run(),
      },
    ],
  ],
  [
    'advanced',
    [
      {
        id: 'ai',
        icon: '✨',
        keywords: [
          'ia',
          'ai',
          'intelligence',
          'assistant',
          'rédiger',
          'write',
          'résumer',
          'summarize',
          'générer',
          'generate',
        ],
        // Invite au curseur (`AiSlashPrompt`), seulement quand l'IA est activée dans les réglages.
        available: () => !!useAi.getState().config,
        run: (e, r) => {
          e.chain().focus().deleteRange(r).run();
          const at = e.view.coordsAtPos(r.from);
          useAiPrompt.getState().open(r.from, { left: at.left, top: at.bottom + 6 });
        },
      },
      {
        id: 'code',
        icon: '</>',
        keywords: ['code', 'pre', 'programme', 'syntaxe'],
        run: (e, r) => e.chain().focus().deleteRange(r).toggleCodeBlock().run(),
      },
      {
        id: 'voiceNote',
        icon: '🎙',
        keywords: ['vocal', 'voix', 'voice', 'audio', 'dictaphone', 'micro', 'enregistrer', 'son'],
        run: (e, r) => insertBlock(e, r, { type: 'attachment', attrs: { record: true } }),
      },
      {
        id: 'command',
        icon: '▶',
        keywords: ['commande', 'command', 'terminal', 'shell', 'npm', 'script', 'executer', 'run'],
        // Insère le bloc seulement : rien n'est lancé avant un appui sur « Exécuter ».
        run: (e, r) =>
          e
            .chain()
            .focus()
            .deleteRange(r)
            .setNode('codeBlock', { command: true, language: 'shell' })
            .run(),
      },
      {
        id: 'equation',
        icon: '∑',
        keywords: ['equation', 'math', 'latex', 'katex', 'formule', 'tex'],
        run: (e, r) => insertBlock(e, r, { type: 'mathBlock', attrs: { latex: '' } }),
      },
      {
        id: 'footnote',
        icon: '¹',
        keywords: ['note', 'footnote', 'bas de page', 'renvoi', 'reference', 'fusnota'],
        inline: true,
        run: (e, r) => e.chain().focus().deleteRange(r).insertFootnote().run(),
      },
      {
        id: 'inlineEquation',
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
        id: 'diagramBlock',
        icon: '◇',
        keywords: [
          'diagramme',
          'schema',
          'organigramme',
          'logigramme',
          'carte mentale',
          'tableau blanc',
          'formes',
          'diagram',
          'flowchart',
          'whiteboard',
        ],
        run: (e, r) => insertBlock(e, r, { type: 'diagram' }),
      },
      {
        id: 'mermaid',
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
          'diagram',
        ],
        run: (e, r) => insertBlock(e, r, { type: 'mermaid', attrs: { code: '' } }),
      },
      {
        id: 'calc',
        icon: '=',
        keywords: [
          'calc',
          'calculation',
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
    'databases',
    [
      {
        id: 'databaseView',
        icon: '▤',
        keywords: ['base', 'database', 'vue', 'tableau', 'table', 'bdd'],
        run: (e, r) => insertBlock(e, r, { type: 'databaseView' }),
      },
      {
        id: 'databaseBoard',
        icon: '▥',
        keywords: ['kanban', 'board', 'base', 'colonnes', 'tableau'],
        run: (e, r) => insertBlock(e, r, { type: 'databaseView', attrs: { prefer: 'board' } }),
      },
      {
        id: 'databaseCalendar',
        icon: '🗓',
        keywords: ['calendrier', 'calendar', 'base', 'agenda'],
        run: (e, r) => insertBlock(e, r, { type: 'databaseView', attrs: { prefer: 'calendar' } }),
      },
    ],
  ],
  [
    'connectors',
    [
      {
        id: 'jiraIssue',
        icon: <ConnectorMark id="jira" size={34} />,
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
        id: 'githubIssue',
        icon: <ConnectorMark id="github" size={34} />,
        keywords: ['github', 'issue', 'ticket', 'bug', 'depot', 'repo', 'gh'],
        run: (e, r) =>
          e
            .chain()
            .focus()
            .deleteRange(r)
            .insertContent({ type: 'githubIssue', attrs: { reference: '' } })
            .run(),
        available: () => {
          const { enabled, accounts } = useGitHub.getState();
          return enabled && accounts.length > 0;
        },
      },
      {
        id: 'githubPulls',
        icon: <ConnectorMark id="github" size={34} />,
        keywords: ['github', 'pull', 'request', 'pr', 'relire', 'review', 'revue', 'gh'],
        run: (e, r) =>
          e.chain().focus().deleteRange(r).insertContent({ type: 'githubPullRequests' }).run(),
        available: () => {
          const { enabled, accounts } = useGitHub.getState();
          return enabled && accounts.length > 0;
        },
      },
      {
        id: 'jiraList',
        icon: <ConnectorMark id="jira" size={34} />,
        keywords: ['jira', 'liste', 'filtre', 'jql', 'requete', 'tickets', 'list', 'filter'],
        run: (e, r) => e.chain().focus().deleteRange(r).insertContent({ type: 'jiraList' }).run(),
        available: () => useJira.getState().enabled,
      },
      {
        id: 'jiraMine',
        icon: <ConnectorMark id="jira" size={34} />,
        keywords: ['jira', 'mes', 'assignes', 'tickets', 'moi', 'mine', 'assigned'],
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
        id: 'jiraBoard',
        icon: <ConnectorMark id="jira" size={34} />,
        keywords: ['jira', 'tableau', 'board', 'scrum', 'kanban', 'sprint'],
        run: (e, r) => e.chain().focus().deleteRange(r).insertContent({ type: 'jiraBoard' }).run(),
        available: () => useJira.getState().enabled,
      },
      {
        id: 'confluenceFavourites',
        icon: <ConnectorMark id="confluence" size={34} />,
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
        id: 'confluenceWatched',
        icon: <ConnectorMark id="confluence" size={34} />,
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

/**
 * Commandes du menu, avec leurs textes dans la langue courante : construites à l'appel (et non
 * au chargement du module) pour suivre un changement de langue sans relancer.
 */
export function slashItems(): SlashItem[] {
  return GROUPS.flatMap(([group, items]) => {
    const groupTitle = t(`editor.slash.groups.${group}`);
    return items.map(({ id, ...item }) => ({
      ...item,
      key: id,
      title: slashTitle(id),
      hint: t(`editor.slash.items.${id}.hint`),
      group: groupTitle,
    }));
  });
}

/** Commandes correspondant à la saisie (titre ou mot-clé, sans accents ni casse) et disponibles. */
export function filterItems(query: string): SlashItem[] {
  const q = normalize(query);
  const matches = slashItems().filter(
    (item) =>
      (item.available?.() ?? true) &&
      [item.title, ...item.keywords].some((k) => normalize(k).includes(q)),
  );
  if (!q) return matches;
  // Classement (tri stable : l'ordre des groupes est gardé à égalité) : le titre commence par la
  // saisie (« /tab » : « Tableau ») ; puis un mot-clé ou un mot du titre (« Graphique de tableur ») ;
  // puis tout le reste, qui ne fait que la contenir (« /ia » : « dépliant »).
  const rank = (item: SlashItem) => {
    if (normalize(item.title).startsWith(q)) return 0;
    const words = [item.title, ...item.keywords].flatMap((k) => normalize(k).split(/[\s-]+/));
    return words.some((word) => word.startsWith(q)) ? 1 : 2;
  };
  const ranks = new Map(matches.map((item) => [item, rank(item)]));
  return [...matches].sort((a, b) => ranks.get(a)! - ranks.get(b)!);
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
        // Les commandes récentes remontent (#21) : groupe « Récents » sans saisie, en tête sinon.
        items: ({ query }) =>
          withRecents(filterItems(query), query, recentSlashIds(), t('editor.slash.groups.recent')),
        command: ({ editor, range, props }) => {
          recordSlashUse(props.key.replace(/^recent:/, ''));
          props.run(editor, range);
        },
        render: floatingMenu<SlashItem>(() => t('editor.slash.empty')),
      }),
    ];
  },
});
