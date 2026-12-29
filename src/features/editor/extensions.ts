import type { AnyExtension } from '@tiptap/core';
import { TaskList } from '@tiptap/extension-list';
import { RichTaskItem } from './richTask';
import { TextStyle } from '@tiptap/extension-text-style';
import { Placeholder } from '@tiptap/extensions';
import StarterKit from '@tiptap/starter-kit';
import { InsertDrop } from './insertBlocks';
import { DividerVariant, PageBreak } from './pageLayout';
import { DecoratedDocument } from '@/features/decor/decoratedDocument';
import { t as translate } from '@/i18n';
import { BlockColor } from './BlockHandle';
import { bulletJournalExtensions } from './bulletJournal';
import { BlockFormat } from './blockFormat';
import { Callout, Column, Columns, tableExtensions, toggleExtensions } from './blocks';
import { ActionButton } from './actionButton';
import { CalcBlock } from './CalcBlock';
import { TrackerBlock } from './TrackerBlock';
import { IngredientsBlock, StepsBlock } from '@/features/recipes/RecipeBlocks';
import { CodeBlock } from './codeBlock';
import { ConfluenceListBlock, ConfluencePageBlock } from './confluenceBlocks';
import { DatabaseInline } from './databaseView';
import { DrawingBlock } from './drawing';
import { EmbedBlock } from './embed';
import { EmojiSuggest } from './emoji';
import { Footnote } from './footnotes';
import { IndexTerm } from './indexTerms';
import { InlineCalc } from './inlineCalc';
import { Italic } from './italic';
import { GitHubIssueBlock } from './GitHubIssueBlock';
import { GitHubPullsBlock } from './GitHubPullsBlock';
import { JiraIssueBlock } from './JiraIssueBlock';
import { JiraBoardBlock, JiraListBlock } from './jiraCollections';
import { LinkPreviewBlock } from './LinkPreviewBlock';
import { markdownExtensions } from './markdown';
import { mathExtensions } from './math';
import { mediaExtensions } from './media';
import { mentionExtensions } from './mentions';
import { MermaidBlock } from './mermaid';
import { ItemHead, itemLabel } from './itemHead';
import { NestingKeys } from './nestingKeys';
import { DiagramBlock } from './diagramBlock';
import { PageContext, pageLinkExtensions } from './pageLinks';
import { PortfolioEmbed } from './portfolioEmbed';
import { DatabaseChart } from './databaseChart';
import { WhiteboardBlock } from './whiteboardBlock';
import { SheetChart } from './sheetChart';
import { blockRefExtensions } from './blockRef';
import { SearchFlash } from './searchFlash';
import { PageSearch } from './pageSearch';
import { SlashCommands } from './slashCommands';
import { TableOfContents } from './toc';
import { ClearFormatting, Subscript, Superscript } from './textMarks';
import { TextCaseCommands } from './textCase';
import { NoBreakSpace } from './specialChars';
import { CODE_EXCLUDES } from './markRules';
import { GradientEmoji, HighlightPaint, TextPaint } from './paint';
import { PageTreeBlock } from './pageTree';

/** Kit de base, avec le code en ligne qui n'exclut que les marques d'apparence. */
const BaseKit = StarterKit.extend({
  addExtensions() {
    return (this.parent?.() ?? []).map((extension) =>
      extension.name === 'code'
        ? extension.extend({ excludes: CODE_EXCLUDES.join(' ') })
        : extension,
    );
  },
});

/**
 * Extensions de l'éditeur de documents : schéma (nœuds, marques) et comportements. Partagées par
 * l'éditeur et les tests qui ont besoin du même schéma (documents en Yjs, #101).
 *
 * `collaborative` : le document est un `Y.Doc` (extension Collaboration ajoutée par l'éditeur),
 * l'historique de ProseMirror est alors remplacé par celui de Yjs.
 * `readOnly` : contenu montré sans édition (bloc cité, #21) ; ni paragraphe ajouté en fin de
 * document, ni texte d'invite, ni menu « / ».
 */
export function documentExtensions(
  pageId: string,
  collaborative = false,
  readOnly = false,
): AnyExtension[] {
  const extensions: AnyExtension[] = [
    // Document avec ses décorations (#91, attribut du nœud racine).
    DecoratedDocument,
    // Bloc ouvert depuis la recherche, mis en valeur (#5).
    SearchFlash,
    // Recherche dans la page (barre du document).
    PageSearch,
    // Le kit garde toujours un paragraphe après le dernier bloc (aperçu, calcul…) pour pouvoir
    // continuer à écrire : son extension `trailingNode` suffit, ne pas l'ajouter une seconde fois.
    BaseKit.configure({
      document: false,
      italic: false,
      // Annuler et rétablir passent par Yjs (historique de l'extension Collaboration) quand le
      // document est un `Y.Doc` (#101) : celui de ProseMirror ne verrait pas les fusions.
      ...(collaborative && { undoRedo: false as const }),
      // Les liens s'ouvrent par Ctrl/⌘ + clic ou depuis leur carte d'aperçu ; le collage d'une
      // adresse est géré par LinkPreviewBlock (aperçu enrichi dans une ligne vide).
      dropcursor: { class: 'drop-cursor', width: 2 },
      ...(readOnly && { trailingNode: false as const }),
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
    // Surlignage et couleur du texte, unis ou en dégradé (onglet Format, menu « A » des barres).
    HighlightPaint.configure({ multicolor: true }),
    TextStyle,
    TextPaint,
    GradientEmoji,
    // Exposant et indice (exclusifs l'un de l'autre), « Effacer la mise en forme ».
    Superscript,
    Subscript,
    ClearFormatting,
    // Changement de casse (« Aa » de la barre de la sélection, Maj + F3).
    TextCaseCommands,
    // Espace insécable au clavier (⌘/Ctrl + Maj + Espace).
    NoBreakSpace,
    TaskList,
    // Case à cocher avec ses détails : échéance, rappel, répétition, priorité, indicateur.
    RichTaskItem.configure({
      nested: true,
      // Lu à chaque rendu de la case : suit la langue de l'interface.
      a11y: {
        // Une tâche qui ne contient qu'une carte (un lien affiché en aperçu) porte son titre.
        checkboxLabel: (node) => {
          const text = itemLabel(node);
          return text
            ? translate('editor.taskCheckbox', { text })
            : translate('editor.taskCheckboxEmpty');
        },
      },
    }),
    // Bullet journal (#113) : entrées à puces signifiantes.
    ...bulletJournalExtensions,
    // Fonction relue à chaque rendu des décorations : le texte suit la langue courante.
    Placeholder.configure({ placeholder: () => translate('editor.format.placeholder') }),
    Italic,
    ActionButton,
    CalcBlock,
    TrackerBlock,
    // Recettes (D7.5) : ingrédients recalculés, étapes minutées.
    IngredientsBlock,
    StepsBlock,
    InlineCalc,
    // Notes de bas de page (L1.1, ADR 0016 §2).
    Footnote,
    // Termes de l'index du livre (L1.7, ADR 0016 §4).
    IndexTerm,
    LinkPreviewBlock,
    JiraIssueBlock,
    GitHubIssueBlock,
    GitHubPullsBlock,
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
    PageContext.configure({ pageId }),
    CodeBlock,
    TableOfContents,
    // Sommaire des pages (E1.2) : une branche de l'arbre, à jour en direct.
    PageTreeBlock,
    ...mathExtensions,
    MermaidBlock,
    DiagramBlock,
    EmbedBlock,
    DrawingBlock,
    DatabaseInline,
    PortfolioEmbed,
    WhiteboardBlock,
    SheetChart,
    DatabaseChart,
    // Citation de bloc et bloc synchronisé (#21), avec l'identifiant stable des blocs cités.
    ...blockRefExtensions,
    ...mentionExtensions,
    EmojiSuggest,
    BlockColor,
    BlockFormat,
    ...markdownExtensions,
    DividerVariant,
    PageBreak,
    InsertDrop,
    // Tab et Maj + Tab : entrer dans un conteneur (encadré, bloc dépliant, citation) et en sortir.
    // Première ligne vide d'un élément de liste au-dessus d'une carte : repliée hors du curseur.
    ItemHead,
    NestingKeys,
    SlashCommands,
  ];
  const editingOnly = new Set(['trailingNode', 'placeholder', 'slashCommands']);
  return readOnly ? extensions.filter((e) => !editingOnly.has(e.name)) : extensions;
}
