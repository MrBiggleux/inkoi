import { Extension, mergeAttributes, Node, type Editor, type Range } from '@tiptap/core';
import { PluginKey } from '@tiptap/pm/state';
import { NodeViewWrapper, ReactNodeViewRenderer, type NodeViewProps } from '@tiptap/react';
import Suggestion from '@tiptap/suggestion';
import { ArrowUpRight, CornerDownRight, FilePlus2 } from 'lucide-react';
import { useEffect } from 'react';
import { PageIcon } from '@/components/PageIcon';
import { coverStyle, useCoverImage } from '@/features/cover/covers';
import { RowIcon } from '@/features/database/RowIcon';
import { describeError, t, useT } from '@/i18n';
import { backend } from '@/lib/backend';
import type { PageCover, PageSummary } from '@/lib/types';
import { useRowLabel } from '@/store/rowLabels';
import { openRow } from '@/store/rowTarget';
import { toast } from '@/store/toasts';
import { useWorkspace } from '@/store/workspace';
import { useBacklinkSources } from './backlinks';
import { floatingMenu, type MenuChoice } from './floatingMenu';
import { columnsOf } from './pageDisplay';
import { usePagePreview } from './pagePreview';
import { ROW_CHOICES, rowChoices } from './rowChoices';
import { opener, pageOpener } from '@/app/pageOpener';
import { shortcutText } from '@/lib/shortcuts';
import { foldedIncludes, foldQuery } from '@/lib/fold';

// --- Page en cours ------------------------------------------------------------------------------

/** Identifiant de la page éditée, pour créer des sous-pages depuis l'éditeur. */
export const PageContext = Extension.create<{ pageId: string | null }, { pageId: string | null }>({
  name: 'pageContext',
  addOptions: () => ({ pageId: null }),
  addStorage() {
    return { pageId: this.options.pageId };
  },
});

export const currentPageId = (editor: Editor): string | null =>
  (editor.storage as unknown as Record<string, { pageId?: string | null }>).pageContext?.pageId ??
  null;

/** Bulle d'un lien vers une page : où il mène, et le geste du nouvel onglet (#518). */
const openTip = (title: string) =>
  t('editor.pages.openTip', { title, shortcut: shortcutText('openInNewTab', t) });

/** Titre affiché d'une page, avec un repli si elle n'a pas de nom. */
const titleOf = (page: PageSummary | undefined) =>
  page ? page.title || t('editor.untitled') : t('editor.pages.deleted');

/** Lien cliquable vers une page, à jour de son titre et de son icône. */
function PageChip({ pageId, block = false }: { pageId: string; block?: boolean }) {
  // Astuce React : le hook abonne la puce à la langue ; elle est redessinée quand elle change.
  const t = useT();
  const page = useWorkspace((s) => s.pages.find((p) => p.id === pageId));
  return (
    <span
      className={`page-chip${block ? ' block' : ''}${page ? '' : ' missing'}`}
      role="link"
      tabIndex={0}
      title={page ? openTip(titleOf(page)) : t('editor.pages.deletedTitle')}
      // Clic : ici ; Ctrl / ⌘ + clic, clic du milieu, Ctrl / ⌘ + Entrée ou menu : dans un nouvel
      // onglet (#518).
      {...(page && pageOpener(page.id, { keys: true }))}
    >
      {page ? (
        <PageIcon kind={page.kind} icon={page.icon} size={block ? 18 : 14} />
      ) : (
        <ArrowUpRight size={14} />
      )}
      <span className="page-chip-title">{titleOf(page)}</span>
    </span>
  );
}

/**
 * Lien cliquable vers une ligne de base (ADR 0021 §5) : son icône et son titre, lus dans le cœur
 * sans charger sa base (`useRowLabel`). Sans icône, la ligne prend celle de sa base, comme dans
 * les onglets.
 *
 * Ligne supprimée, ou base partie avec elle : la mention reste lisible par le titre gardé dans le
 * nœud (`title`), et ne mène nulle part. Pendant la première lecture, ce même titre est affiché.
 */
function RowChip({
  pageId,
  rowId,
  block = false,
  title = '',
}: {
  pageId: string;
  rowId: string;
  block?: boolean;
  /** Titre gardé dans le document, à défaut de celui de la ligne. */
  title?: string;
}) {
  const t = useT();
  const base = useWorkspace((s) => s.pages.find((p) => p.id === pageId));
  const label = useRowLabel(pageId, rowId);
  const missing = !base || label === null;
  const name = label
    ? label.title || t('database.untitled')
    : title || t(missing ? 'editor.pages.rowDeleted' : 'database.untitled');
  const size = block ? 18 : 14;
  return (
    <span
      className={`page-chip${block ? ' block' : ''}${missing ? ' missing' : ''}`}
      role="link"
      tabIndex={0}
      title={missing ? t('editor.pages.rowDeletedTitle') : openTip(name)}
      {...(missing ? {} : opener((newTab) => openRow(pageId, rowId, newTab), { keys: true }))}
    >
      {missing ? (
        <ArrowUpRight size={14} />
      ) : label?.icon ? (
        <RowIcon icon={label.icon} size={size} />
      ) : (
        <PageIcon kind={base.kind} icon={base.icon} size={size} />
      )}
      <span className="page-chip-title">{name}</span>
    </span>
  );
}

/** Lien vers une page, ou vers l'une de ses lignes (`rowId`). */
function LinkChip({
  pageId,
  rowId,
  block,
  title,
}: {
  pageId: string;
  rowId?: string | null;
  block?: boolean;
  title?: string;
}) {
  return rowId ? (
    <RowChip pageId={pageId} rowId={rowId} block={block} title={title} />
  ) : (
    <PageChip pageId={pageId} block={block} />
  );
}

// --- Sous-page (bloc) ---------------------------------------------------------------------------

/**
 * Garde dans le document le titre actuel de la page liée, ou de la ligne liée : les exports
 * (Markdown, PDF…) l'affichent sans avoir besoin de l'arborescence, et une ligne supprimée laisse
 * derrière elle une mention qui porte encore son nom (ADR 0021 §5).
 */
function useSyncedTitle(
  node: NodeViewProps['node'],
  updateAttributes: NodeViewProps['updateAttributes'],
) {
  const pageId = node.attrs.pageId as string | null;
  const rowId = (node.attrs.rowId as string | null) || null;
  const pageTitle = useWorkspace((s) => s.pages.find((p) => p.id === pageId)?.title);
  const label = useRowLabel(rowId ? pageId : null, rowId);
  // Ligne pas encore lue, ou supprimée : le titre gardé ne change pas.
  const title = rowId ? label?.title : pageTitle;
  useEffect(() => {
    if (title !== undefined && title !== node.attrs.title) updateAttributes({ title });
  }, [title, node.attrs.title, updateAttributes]);
}

/** Couverture d'une carte de page ; une image en pièce jointe attend l'adresse du moteur. */
function PageCardCover({ cover }: { cover: PageCover }) {
  const image = useCoverImage(cover);
  return <div className="page-card-cover" style={coverStyle(cover, image)} />;
}

/** Carte d'une page (#317) : couverture, icône, titre et début du texte. */
function PageCard({ pageId }: { pageId: string }) {
  const t = useT();
  const page = useWorkspace((s) => s.pages.find((p) => p.id === pageId));
  const preview = usePagePreview(pageId, page?.updatedAt, !!page);
  return (
    <div
      className={`page-card${page ? '' : ' missing'}`}
      role="link"
      tabIndex={0}
      title={page ? openTip(titleOf(page)) : t('editor.pages.deletedTitle')}
      {...(page && pageOpener(page.id, { keys: true }))}
    >
      {preview?.cover && <PageCardCover cover={preview.cover} />}
      <div className="page-card-body">
        <div className="page-card-title">
          {page ? (
            <PageIcon kind={page.kind} icon={page.icon} size={18} />
          ) : (
            <ArrowUpRight size={16} />
          )}
          <span>{titleOf(page)}</span>
        </div>
        {preview?.excerpt && <p className="page-card-excerpt">{preview.excerpt}</p>}
      </div>
    </div>
  );
}

function PageLinkView({ node, updateAttributes, selected }: NodeViewProps) {
  useSyncedTitle(node, updateAttributes);
  const rowId = (node.attrs.rowId as string | null) || null;
  // Une ligne n'a pas de carte (son aperçu se lit dans sa base) : toujours le lien.
  const card = node.attrs.display === 'card' && !rowId;
  return (
    <NodeViewWrapper
      className={`page-link-block${card ? ' as-card' : ''}${selected ? ' selected' : ''}`}
      data-drag-handle
      contentEditable={false}
    >
      {card ? (
        <PageCard pageId={node.attrs.pageId} />
      ) : (
        <LinkChip pageId={node.attrs.pageId} rowId={rowId} title={node.attrs.title} block />
      )}
    </NodeViewWrapper>
  );
}

/** Ligne de base visée par une mention ou un bloc « page » (ADR 0021 §5), portée par `data-row`. */
const rowIdAttribute = {
  default: null,
  parseHTML: (el: HTMLElement) => el.getAttribute('data-row') || null,
  renderHTML: (attrs: Record<string, unknown>) =>
    typeof attrs.rowId === 'string' && attrs.rowId ? { 'data-row': attrs.rowId } : {},
};

/**
 * Bloc « page » : une sous-page (ou toute autre page) affichée comme une ligne ou une carte. Avec
 * `rowId`, une ligne de la base `pageId`.
 */
export const PageLinkBlock = Node.create({
  name: 'pageLink',
  group: 'block',
  atom: true,
  draggable: true,
  addAttributes: () => ({
    pageId: { default: null },
    rowId: rowIdAttribute,
    title: { default: '' },
    display: {
      default: 'link',
      parseHTML: (el) => (el.getAttribute('data-display') === 'card' ? 'card' : 'link'),
      renderHTML: (a) => (a.display === 'card' ? { 'data-display': 'card' } : {}),
    },
    columns: {
      default: 1,
      parseHTML: (el) => columnsOf(el.getAttribute('data-card-columns')),
      renderHTML: (a) =>
        columnsOf(a.columns) > 1 ? { 'data-card-columns': columnsOf(a.columns) } : {},
    },
  }),
  parseHTML: () => [
    {
      tag: 'div[data-page-link]',
      getAttrs: (el) => ({ pageId: el.getAttribute('data-page-link') }),
    },
  ],
  renderHTML: ({ node, HTMLAttributes }) => [
    'div',
    mergeAttributes(HTMLAttributes, { 'data-page-link': node.attrs.pageId }),
    node.attrs.title || t('editor.pages.fallback'),
  ],
  addNodeView() {
    // Les attributs posés sur l'enveloppe extérieure placent les cartes en grille (editor.css).
    return ReactNodeViewRenderer(PageLinkView, {
      attrs: ({ node }) => ({
        'data-display': node.attrs.display === 'card' ? 'card' : 'link',
        'data-card-columns': String(columnsOf(node.attrs.columns)),
      }),
    });
  },
});

/** Crée une sous-page de la page éditée, insère son lien, enregistre puis l'ouvre. */
export async function createSubpage(editor: Editor, range?: Range, title = '') {
  const parentId = currentPageId(editor);
  const { create, update, open } = useWorkspace.getState();
  try {
    const child = await create('document', parentId, { title }, { open: false });
    const chain = editor.chain().focus();
    (range ? chain.deleteRange(range) : chain)
      .insertContent({ type: 'pageLink', attrs: { pageId: child.id, title } })
      .run();
    // Enregistré tout de suite : l'éditeur va se fermer en ouvrant la sous-page.
    if (parentId) await update(parentId, { content: editor.getJSON() });
    open(child.id);
  } catch (e) {
    toast(t('editor.pages.subpageFailed', { error: describeError(e) }), 'error');
  }
}

// --- Mention d'une page (en ligne, « [[ ») ------------------------------------------------------

function PageMentionView({ node, updateAttributes }: NodeViewProps) {
  useSyncedTitle(node, updateAttributes);
  return (
    <NodeViewWrapper as="span" className="page-mention">
      <LinkChip
        pageId={node.attrs.pageId}
        rowId={node.attrs.rowId as string | null}
        title={node.attrs.title}
      />
    </NodeViewWrapper>
  );
}

export interface PageChoice extends MenuChoice {
  pageId?: string;
  /** Ligne de la base `pageId` (ADR 0021 §5), avec son titre à garder dans la mention. */
  rowId?: string;
  rowTitle?: string;
  create?: string;
}

/**
 * Choix de « [[ » : les pages, tout de suite, puis les lignes de base trouvées par le cœur, avant
 * l'entrée « Créer ». Moins de deux caractères : pas de recherche de lignes (elle rendrait tout).
 * Une recherche en échec ne retire rien : les pages restent proposées.
 */
async function mentionChoices(query: string, currentId: string | null): Promise<PageChoice[]> {
  const pages = useWorkspace.getState().pages;
  const choices = pageChoices(pages, query, currentId);
  if (query.trim().length < 2) return choices;
  // Le cœur choisit les lignes (titre qui porte les mots tapés) : autant qu'il en sera montré.
  const hits = await backend.searchRows(query, ROW_CHOICES).catch(() => []);
  const rows = rowChoices(hits, pages);
  if (!rows.length) return choices;
  const create = choices.findIndex((choice) => choice.create);
  return create < 0
    ? [...choices, ...rows]
    : [...choices.slice(0, create), ...rows, ...choices.slice(create)];
}

/** Pages proposées pour « [[ » : titre ou chemin correspondant, les plus récentes d'abord. */
export function pageChoices(
  pages: PageSummary[],
  query: string,
  currentId: string | null,
): PageChoice[] {
  const q = foldQuery(query);
  const found: PageChoice[] = pages
    .filter((p) => p.id !== currentId && foldedIncludes(p.title || t('editor.untitled'), q))
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
    .slice(0, 8)
    .map((p) => ({
      key: p.id,
      pageId: p.id,
      title: p.title || t('editor.untitled'),
      hint: pages.find((parent) => parent.id === p.parentId)?.title,
      icon: <PageIcon kind={p.kind} icon={p.icon} size={16} />,
      group: t('editor.pages.group'),
    }));
  if (query.trim()) {
    found.push({
      key: 'create',
      create: query.trim(),
      title: t('editor.pages.create', { title: query.trim() }),
      hint: t('editor.pages.createHint'),
      icon: <FilePlus2 size={16} />,
      group: t('editor.pages.newGroup'),
    });
  }
  return found;
}

/**
 * Mention d'une page dans le texte, insérée avec « [[ » ou la commande « / Lien vers une page ».
 * Avec `rowId`, la mention vise une ligne de la base `pageId` (ADR 0021 §5).
 */
export const PageMention = Node.create({
  name: 'pageMention',
  group: 'inline',
  inline: true,
  atom: true,
  selectable: true,

  addAttributes: () => ({
    pageId: { default: null },
    rowId: rowIdAttribute,
    title: { default: '' },
  }),
  parseHTML: () => [
    {
      tag: 'span[data-page-mention]',
      getAttrs: (el) => ({
        pageId: el.getAttribute('data-page-mention'),
        title: el.textContent ?? '',
      }),
    },
  ],
  renderHTML: ({ node, HTMLAttributes }) => [
    'span',
    mergeAttributes(HTMLAttributes, { 'data-page-mention': node.attrs.pageId }),
    node.attrs.title || t('editor.pages.fallback'),
  ],
  renderText: ({ node }) => `[[${node.attrs.title || t('editor.pages.fallback')}]]`,

  addNodeView() {
    return ReactNodeViewRenderer(PageMentionView);
  },

  addProseMirrorPlugins() {
    return [
      Suggestion<PageChoice, PageChoice>({
        editor: this.editor,
        pluginKey: new PluginKey('pageMentionSuggestion'),
        char: '[[',
        allowSpaces: true,
        items: ({ query, editor }) => mentionChoices(query, currentPageId(editor)),
        command: ({ editor, range, props }) => {
          if (props.create) {
            void createMentionedPage(editor, range, props.create);
            return;
          }
          const title = props.rowId
            ? (props.rowTitle ?? '')
            : (useWorkspace.getState().pages.find((p) => p.id === props.pageId)?.title ?? '');
          const attrs = props.rowId
            ? { pageId: props.pageId, rowId: props.rowId, title }
            : { pageId: props.pageId, title };
          editor
            .chain()
            .focus()
            .deleteRange(range)
            .insertContent([
              { type: 'pageMention', attrs },
              { type: 'text', text: ' ' },
            ])
            .run();
        },
        // Les pages, connues ici, sans attendre le cœur ; les lignes s'y ajoutent à l'arrivée.
        render: floatingMenu<PageChoice>(
          () => t('editor.pages.empty'),
          ({ query, editor }) =>
            pageChoices(useWorkspace.getState().pages, query, currentPageId(editor)),
        ),
      }),
    ];
  },
});

/** « Créer “Titre” » depuis « [[ » : nouvelle sous-page, mentionnée sans quitter la page en cours. */
export async function createMentionedPage(editor: Editor, range: Range, title: string) {
  const { create } = useWorkspace.getState();
  const page = await create('document', currentPageId(editor), { title }, { open: false });
  editor
    .chain()
    .focus()
    .deleteRange(range)
    .insertContent([
      { type: 'pageMention', attrs: { pageId: page.id, title } },
      { type: 'text', text: ' ' },
    ])
    .run();
}

// --- Rétroliens ---------------------------------------------------------------------------------

/**
 * Ce qui mentionne cette page, affiché sous le document (« Rétroliens ») : des pages, et les
 * lignes de base dont le contenu la cite, chacune nommée (ADR 0021 §5).
 */
export function Backlinks({ pageId }: { pageId: string }) {
  const t = useT();
  const sources = useBacklinkSources(pageId);
  if (!sources?.length) return null;
  // Le texte compte des pages : deux lignes d'une même base n'en font qu'une.
  const count = new Set(sources.map((source) => source.pageId)).size;
  return (
    <section className="backlinks" contentEditable={false}>
      <h4>
        <CornerDownRight size={13} /> {t('editor.pages.backlinks', { count })}
      </h4>
      <div className="backlinks-list">
        {sources.map((source) => (
          <LinkChip
            key={`${source.pageId}/${source.rowId ?? ''}`}
            pageId={source.pageId}
            rowId={source.rowId}
          />
        ))}
      </div>
    </section>
  );
}

export const pageLinkExtensions = [PageLinkBlock, PageMention];
