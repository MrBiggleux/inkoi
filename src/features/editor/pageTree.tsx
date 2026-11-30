import { mergeAttributes, Node } from '@tiptap/core';
import { NodeViewWrapper, ReactNodeViewRenderer, type ReactNodeViewProps } from '@tiptap/react';
import { ChevronRight, FolderTree } from 'lucide-react';
import { memo, useCallback, useMemo, useState, type KeyboardEvent } from 'react';
import { Select, type SelectItem } from '@/bestiaire/Select';
import { PageIcon } from '@/components/PageIcon';
import { useT } from '@/i18n';
import type { PageSummary } from '@/lib/types';
import { useWorkspace } from '@/store/workspace';
import { currentPageId } from './pageLinks';
import {
  countItems,
  PAGE_TREE,
  PAGE_TREE_DEPTHS,
  pageTreeOf,
  readPageTree,
  rootIdOf,
  type PageTreeDepth,
  type PageTreeItem,
} from './pageTreeModel';
import { pageOpener } from '@/app/pageOpener';

/** Au-delà, les sections s'ouvrent repliées : la branche se déplie à la demande. */
const OPEN_LIMIT = 200;

interface ItemProps {
  item: PageTreeItem;
  level: number;
  collapsed: ReadonlySet<string>;
  toggle: (id: string) => void;
}

/**
 * Une page du sommaire et ses sous-pages. Astuce React : `memo` + une fonction `toggle` stable
 * (`useCallback`) ; une page inchangée garde le même objet `PageSummary`, donc l'enregistrement
 * d'une page ne redessine que sa ligne.
 */
const Item = memo(function Item({ item, level, collapsed, toggle }: ItemProps) {
  const t = useT();
  const { page, children } = item;
  const open = children.length > 0 && !collapsed.has(page.id);
  const title = page.title || t('common.untitled');
  return (
    <li>
      <div className="page-tree-row" style={{ paddingLeft: (level - 1) * 16 }}>
        {children.length > 0 ? (
          <button
            type="button"
            className="page-tree-toggle"
            tabIndex={-1}
            aria-label={open ? t('editor.pageTree.collapse') : t('editor.pageTree.expand')}
            onClick={() => toggle(page.id)}
          >
            <ChevronRight size={13} style={{ transform: `rotate(${open ? 90 : 0}deg)` }} />
          </button>
        ) : (
          <span className="page-tree-toggle" aria-hidden />
        )}
        <button
          type="button"
          className="page-tree-link"
          data-page-id={page.id}
          aria-expanded={children.length ? open : undefined}
          // Clic : ici ; Ctrl / ⌘ + clic, clic du milieu, Ctrl / ⌘ + Entrée ou menu : dans un
          // nouvel onglet (#518).
          {...pageOpener(page.id)}
          // Le focus ne passe pas au bouton à la souris : l'éditeur, détruit par l'ouverture de
          // l'autre page, ne reçoit pas d'évènement de perte de focus après coup. (Pour le clic du
          // milieu aussi : ni défilement automatique.)
          onMouseDown={(e) => e.preventDefault()}
        >
          <PageIcon kind={page.kind} icon={page.icon} size={14} />
          <span>{title}</span>
        </button>
      </div>
      {open && (
        <ul>
          {children.map((child) => (
            <Item
              key={child.page.id}
              item={child}
              level={level + 1}
              collapsed={collapsed}
              toggle={toggle}
            />
          ))}
        </ul>
      )}
    </li>
  );
});

/** Ancêtres d'une page, du parent à la racine. */
function ancestors(pages: readonly PageSummary[], id: string | null): PageSummary[] {
  const byId = new Map(pages.map((p) => [p.id, p]));
  const out: PageSummary[] = [];
  let current = id ? byId.get(id)?.parentId : null;
  while (current && !out.some((p) => p.id === current)) {
    const page = byId.get(current);
    if (!page) break;
    out.push(page);
    current = page.parentId;
  }
  return out;
}

function PageTreeView({ node, editor, selected, updateAttributes }: ReactNodeViewProps) {
  const t = useT();
  const pages = useWorkspace((s) => s.pages);
  const pageId = currentPageId(editor);
  const { root, depth } = readPageTree(node.attrs);
  const rootId = rootIdOf(root, pageId, pages);
  const items = useMemo(
    () => (rootId === undefined ? [] : pageTreeOf(pages, rootId, depth)),
    [pages, rootId, depth],
  );
  // Sections repliées à la main ; une grande branche s'ouvre repliée (premier niveau seul).
  const [collapsed, setCollapsed] = useState<ReadonlySet<string>>(() =>
    countItems(items) > OPEN_LIMIT ? new Set(items.map((i) => i.page.id)) : new Set(),
  );
  const toggle = useCallback((id: string) => {
    setCollapsed((set) => {
      const next = new Set(set);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }, []);

  const untitled = t('common.untitled');
  const rootOptions = useMemo((): SelectItem<string>[] => {
    const option = (p: PageSummary) => ({
      value: p.id,
      label: p.title || untitled,
      icon: <PageIcon kind={p.kind} icon={p.icon} size={14} />,
    });
    const chain = ancestors(pages, pageId);
    const tops = pages
      .filter((p) => p.parentId === null && !chain.some((c) => c.id === p.id) && p.id !== pageId)
      .sort((a, b) => a.position - b.position);
    const chosen = root !== 'self' && root !== 'all' ? pages.find((p) => p.id === root) : null;
    return [
      { value: 'self', label: t('editor.pageTree.rootSelf') },
      { value: 'all', label: t('editor.pageTree.rootAll') },
      ...(chosen && !chain.includes(chosen) && !tops.includes(chosen) ? [option(chosen)] : []),
      ...(chain.length
        ? [`#${t('editor.pageTree.ancestors')}` as const, ...chain.map(option)]
        : []),
      ...(tops.length ? [`#${t('editor.pageTree.topLevel')}` as const, ...tops.map(option)] : []),
    ];
  }, [pages, pageId, root, t, untitled]);
  const depthOptions = PAGE_TREE_DEPTHS.map((d) => ({
    value: String(d),
    label: d === 0 ? t('editor.pageTree.depthAll') : t('editor.pageTree.depth', { count: d }),
  }));

  // Clavier : flèches haut et bas d'une page à l'autre, droite et gauche pour déplier et replier.
  const onKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    const target = event.target as HTMLElement;
    if (!target.classList.contains('page-tree-link')) return;
    const links = [...event.currentTarget.querySelectorAll<HTMLElement>('.page-tree-link')];
    const index = links.indexOf(target);
    const id = target.dataset.pageId ?? '';
    const expandable = target.getAttribute('aria-expanded');
    let next: HTMLElement | undefined;
    if (event.key === 'ArrowDown') next = links[index + 1];
    else if (event.key === 'ArrowUp') next = links[index - 1];
    else if (event.key === 'Home') next = links[0];
    else if (event.key === 'End') next = links.at(-1);
    else if (event.key === 'ArrowRight' && expandable === 'false') toggle(id);
    else if (event.key === 'ArrowLeft' && expandable === 'true') toggle(id);
    else return;
    event.preventDefault();
    event.stopPropagation();
    next?.focus();
  };

  const title = t('editor.pageTree.title');
  return (
    <NodeViewWrapper
      className={`toc-block page-tree${selected ? ' is-selected' : ''}`}
      contentEditable={false}
    >
      <div className="page-tree-head">
        <p className="toc-title">
          <FolderTree size={14} aria-hidden /> {title}
        </p>
        {editor.isEditable && (
          <div className="page-tree-settings">
            <Select
              value={root}
              options={rootOptions}
              onChange={(value) => updateAttributes({ root: value })}
              aria-label={t('editor.pageTree.root')}
              className="small"
            />
            <Select
              value={String(depth)}
              options={depthOptions}
              onChange={(value) => updateAttributes({ depth: Number(value) as PageTreeDepth })}
              aria-label={t('editor.pageTree.depthLabel')}
              className="small"
            />
          </div>
        )}
      </div>
      {rootId === undefined ? (
        <p className="toc-empty">{t('editor.pageTree.missing')}</p>
      ) : items.length ? (
        <nav aria-label={title} onKeyDown={onKeyDown}>
          <ul className="page-tree-list">
            {items.map((item) => (
              <Item
                key={item.page.id}
                item={item}
                level={1}
                collapsed={collapsed}
                toggle={toggle}
              />
            ))}
          </ul>
        </nav>
      ) : (
        <p className="toc-empty">{t('editor.pageTree.empty')}</p>
      )}
    </NodeViewWrapper>
  );
}

/**
 * Bloc « Sommaire des pages » (E1.2) : les sous-pages d'une page (ou tout l'espace), à jour en
 * direct ; il n'enregistre que sa racine et sa profondeur, jamais les titres.
 */
export const PageTreeBlock = Node.create({
  name: PAGE_TREE,
  group: 'block',
  atom: true,
  draggable: true,

  addAttributes() {
    return {
      root: { default: 'self' },
      depth: { default: 2 },
    };
  },

  parseHTML() {
    return [{ tag: 'nav[data-type="page-tree"]' }];
  },

  renderHTML({ HTMLAttributes }) {
    return ['nav', mergeAttributes(HTMLAttributes, { 'data-type': 'page-tree' })];
  },

  addNodeView() {
    return ReactNodeViewRenderer(PageTreeView);
  },
});
