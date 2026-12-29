import { Extension, type ChainedCommands, type Editor, type Range } from '@tiptap/core';
import { useGitHub } from '@/lib/github';
import Suggestion from '@tiptap/suggestion';
import { TextSelection } from '@tiptap/pm/state';
import { findWrapping } from '@tiptap/pm/transform';
import { ITEM_TYPES, openSlot, slotAfter } from './nesting';
import { useDecor } from '@/store/decor';
import { t, type Messages } from '@/i18n';
import { useConfluence } from '@/lib/confluence';
import { useJira } from '@/lib/jira';
import { ConnectorMark } from '@/features/connectors/ConnectorMark';
import { insertColumns, insertToggle } from './blocks';
import { markFreshWhiteboardBlock } from './whiteboardBlock';
import { floatingMenu, type MenuChoice } from './floatingMenu';
import { dateMentionContent } from './mentions';
import type { DividerVariant } from './pageLayout';
import { openSpecialChars } from './specialChars';
import { armSetup } from '@/features/actionButton/setup';
import { useTableGrid } from './tableGridStore';
import { createSubpage } from './pageLinks';
import { presetAttrs } from './callouts';
import { ingredientsNode, stepsNode } from '@/features/recipes/RecipeBlocks';
import { trackerNode } from '@/features/journal/trackers';
import { useAi, useAiPrompt } from '@/store/ai';
import { recentSlashIds, recordSlashUse, withRecents } from './slashRecents';
import { foldedIncludes, foldQuery, foldTerms, foldText } from '@/lib/fold';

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

/**
 * « Texte » : un paragraphe ordinaire le reste, là où il est. Sans cela `setParagraph`, qui ne
 * trouve rien à changer, retirait le bloc de son conteneur (encadré, citation, élément de liste).
 */
function setText(editor: Editor, range: Range) {
  const chain = editor.chain().focus().deleteRange(range);
  if (editor.state.doc.resolve(range.from).parent.type.name === 'paragraph') return chain.run();
  return chain.setParagraph().run();
}

/**
 * Liste (puces, numéros, tâches) depuis une ligne qui suit le premier paragraphe d'un élément de
 * liste : dans une liste du même type, un élément de plus après celui du curseur ; dans une autre,
 * une sous-liste de ce type dans l'élément. Sans cela la bascule de liste sortait l'élément entier
 * de sa liste. Ailleurs, la bascule ordinaire.
 */
export function setList(
  editor: Editor,
  range: Range,
  list: 'bulletList' | 'orderedList' | 'taskList',
) {
  const item = list === 'taskList' ? 'taskItem' : 'listItem';
  // Astuce Tiptap : les commandes appelées dans `command` écrivent dans la transaction de la
  // chaîne. La commande tapée retirée et la liste posée partent donc ensemble, et s'annulent
  // d'un seul Annuler (avant : deux transactions, deux étapes).
  return editor
    .chain()
    .focus()
    .deleteRange(range)
    .command(({ state, tr, commands }) => {
      const toggle = () =>
        list === 'bulletList'
          ? commands.toggleBulletList()
          : list === 'orderedList'
            ? commands.toggleOrderedList()
            : commands.toggleTaskList();
      const { $from } = state.selection;
      const holder = $from.depth > 1 ? $from.node(-1) : null;
      if (
        !holder ||
        !ITEM_TYPES.has(holder.type.name) ||
        $from.index(-1) === 0 ||
        !$from.parent.isTextblock
      )
        return toggle();
      const itemType = state.schema.nodes[item];
      const listType = state.schema.nodes[list];
      if ($from.node(-2).type !== listType || holder.type !== itemType || $from.parent.content.size)
        return commands.wrapInList(list);
      // Même liste, ligne vide : elle devient l'élément suivant. Les positions lues dans `state`
      // (le document après le retrait de la commande tapée) ne suivent que les étapes d'ici.
      const done = tr.steps.length;
      tr.delete($from.before(), $from.after());
      const after = tr.mapping.slice(done).map($from.after(-1));
      tr.insert(after, itemType.createAndFill()!);
      tr.setSelection(TextSelection.near(tr.doc.resolve(after + 2))).scrollIntoView();
      return true;
    })
    .run();
}

/**
 * Citation ou encadré autour du bloc du curseur. Sur la première ligne d'un élément de liste, que
 * le schéma veut en paragraphe, rien ne pouvait l'entourer et la commande ne faisait rien : le
 * conteneur se pose alors juste après elle, dans l'élément, le curseur dedans.
 */
export function wrapBlock(
  editor: Editor,
  range: Range,
  type: 'blockquote' | 'callout',
  attrs?: Record<string, unknown>,
  origin: 'slash' | 'panel' = 'slash',
) {
  // Depuis le panneau, on insère : une citation dans une citation s'imbrique. Le « / » tapé dans
  // une citation la défait, comme la bascule de la barre.
  const toggled = type === 'blockquote' && origin === 'slash';
  const wrap = (chain: ChainedCommands) =>
    toggled ? chain.toggleBlockquote() : chain.wrapIn(type, attrs);
  // On sait d'abord si le bloc peut être entouré : une chaîne envoie sa transaction même quand une
  // de ses commandes échoue, et la commande tapée (« /encadré ») serait retirée deux fois, avec le
  // texte qui la suit.
  if (wrap(editor.can().chain().deleteRange(range)).run())
    return wrap(editor.chain().focus().deleteRange(range)).run();
  // Une seule transaction : la commande tapée retirée et le conteneur posé s'annulent ensemble.
  const { state } = editor;
  const nodeType = state.schema.nodes[type];
  const tr = state.tr.delete(range.from, range.to);
  const $from = tr.doc.resolve(tr.mapping.map(range.from));
  const at = $from.depth ? $from.after() : $from.pos;
  const $at = tr.doc.resolve(at);
  const fits = $at.parent.canReplaceWith($at.index(), $at.index(), nodeType);
  if (fits) {
    tr.insert(at, nodeType.createAndFill(attrs)!);
    tr.setSelection(TextSelection.near(tr.doc.resolve(at + 2)));
  }
  editor.view.focus();
  // Nulle part où le poser : la commande tapée est retirée quand même, rien d'autre ne change.
  if (fits || tr.docChanged) editor.view.dispatch(tr.scrollIntoView());
  return fits;
}

/**
 * « Transformer » du menu d'un bloc imbriqué : citation ou encadré autour du bloc `pos`, là où il
 * est. Un bloc de texte passe par `wrapBlock`, le curseur dedans. Une liste ou une citation est
 * entourée entière : le curseur dans son premier élément n'entourait rien, et un encadré vide se
 * posait dans cet élément au lieu d'envelopper la liste.
 */
export function wrapBlockAt(editor: Editor, pos: number, type: 'blockquote' | 'callout') {
  const { state } = editor;
  const node = state.doc.nodeAt(pos);
  if (!node) return false;
  if (node.isTextblock) {
    const inside = TextSelection.near(state.doc.resolve(pos + 1));
    editor.view.dispatch(state.tr.setSelection(inside));
    return wrapBlock(editor, { from: inside.from, to: inside.from }, type, undefined, 'panel');
  }
  const range = state.doc.resolve(pos).blockRange(state.doc.resolve(pos + node.nodeSize));
  const wrapping = range && findWrapping(range, state.schema.nodes[type]);
  if (!range || !wrapping) return false;
  const tr = state.tr.wrap(range, wrapping);
  // Le curseur reste dans le bloc entouré (un cran plus profond).
  tr.setSelection(TextSelection.near(tr.doc.resolve(pos + 2)));
  editor.view.focus();
  editor.view.dispatch(tr.scrollIntoView());
  return true;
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
        run: (e, r) => void setText(e, r),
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
        run: (e, r) => void setList(e, r, 'bulletList'),
      },
      {
        id: 'orderedList',
        icon: '1.',
        keywords: ['ol', 'ordered', 'numéro', 'numbered'],
        run: (e, r) => void setList(e, r, 'orderedList'),
      },
      {
        id: 'taskList',
        icon: '☑',
        keywords: ['todo', 'task', 'checkbox', 'tâche'],
        run: (e, r) => void setList(e, r, 'taskList'),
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
        run: (e, r, origin) => void wrapBlock(e, r, 'blockquote', undefined, origin),
      },
      {
        id: 'callout',
        icon: '💡',
        keywords: ['callout', 'encadre', 'note', 'info', 'alerte', 'conseil', 'attention'],
        run: (e, r) => void wrapBlock(e, r, 'callout'),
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
        run: (e, r) => void wrapBlock(e, r, 'callout', presetAttrs(preset)),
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
      {
        id: 'databaseChart',
        icon: '📈',
        keywords: ['graphique', 'chart', 'base', 'database', 'statistiques', 'courbe', 'anneau'],
        run: (e, r) => insertBlock(e, r, { type: 'databaseChart' }),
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
          useTableGrid.getState().open(e, { left: at.left, top: at.bottom + 6 });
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
          useAiPrompt.getState().open(e, r.from, { left: at.left, top: at.bottom + 6 });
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
        id: 'actionButton',
        icon: '🔘',
        keywords: ['bouton', 'button', 'modele', 'template', 'action', 'connecteur', 'dugme'],
        run: (e, r) => (armSetup(), insertBlock(e, r, { type: 'actionButton' })),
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
        // Un cadre d'un tableau blanc existant, par référence (ADR 0023, lot W1.7).
        id: 'whiteboardView',
        icon: '▭',
        keywords: ['tableau blanc', 'cadre', 'whiteboard', 'frame', 'board', 'tabla', 'okvir'],
        run: (e, r) => {
          // Le champ du bloc prend le focus : il reste un tableau à choisir.
          markFreshWhiteboardBlock();
          insertBlock(e, r, { type: 'whiteboardView' });
        },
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
  const q = foldQuery(query);
  const matches = slashItems().filter(
    (item) =>
      (item.available?.() ?? true) &&
      [item.title, ...item.keywords].some((k) => foldedIncludes(k, q)),
  );
  if (!q) return matches;
  // Classement (tri stable : l'ordre des groupes est gardé à égalité) : le titre commence par la
  // saisie (« /tab » : « Tableau ») ; puis un mot-clé ou un mot du titre (« Graphique de tableur ») ;
  // puis tout le reste, qui ne fait que la contenir (« /ia » : « dépliant »).
  const rank = (item: SlashItem) => {
    if (foldText(item.title).startsWith(q)) return 0;
    const words = [item.title, ...item.keywords].flatMap((k) => foldTerms(k));
    return words.some((word) => word.startsWith(q)) ? 1 : 2;
  };
  const ranks = new Map(matches.map((item) => [item, rank(item)]));
  return [...matches].sort((a, b) => ranks.get(a)! - ranks.get(b)!);
}

/** Commandes qui ne posent que du texte : elles restent dans le titre d'un bloc dépliant. */
const TEXT_ONLY = new Set<string>(['emoji', 'specialChars']);

/**
 * Lance une commande du menu « / » sur la plage tapée (`/` et sa saisie). Dans le titre d'un bloc
 * dépliant, qui ne porte que du texte, un bloc ne peut ni le remplacer ni l'entourer (la commande
 * ne faisait rien, ou défaisait le bloc dépliant) : la saisie est retirée du titre et la commande
 * part d'une ligne vide au début du contenu, qui s'ouvre.
 */
export function runSlash(editor: Editor, item: SlashItem, range: Range) {
  const $from = editor.state.doc.resolve(range.from);
  const key = item.key.replace(/^recent:/, '');
  if ($from.parent.type.name !== 'detailsSummary' || TEXT_ONLY.has(key))
    return item.run(editor, range, 'slash');
  const { tr } = editor.state;
  tr.delete(range.from, range.to);
  const slot = slotAfter(tr.doc.resolve(range.from));
  tr.insert(slot.pos, editor.schema.nodes.paragraph.create());
  openSlot(tr, slot).setSelection(TextSelection.create(tr.doc, slot.pos + 1));
  editor.view.dispatch(tr);
  item.run(editor, { from: slot.pos + 1, to: slot.pos + 1 }, 'slash');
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
          runSlash(editor, props, range);
        },
        render: floatingMenu<SlashItem>(() => t('editor.slash.empty')),
      }),
    ];
  },
});
