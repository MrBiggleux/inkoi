import { ChevronRight, Database, FileText, Loader2, Search } from 'lucide-react';
import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { askConfirm } from '@/bestiaire/confirm';
import { Modal } from '@/bestiaire/Modal';
import { NotionReportDialog } from '@/features/settings/NotionReportDialog';
import { describeError, useT } from '@/i18n';
import {
  cancelNotionImport,
  importFromNotion,
  notionTree,
  searchNotion,
  topSelected,
  type NotionItem,
  type NotionNode,
  type NotionProgress,
} from '@/lib/notion';
import { notionFolderTitle, type NotionReport } from '@/lib/notionImport';
import { toast } from '@/store/toasts';
import { SelectionButtons } from './SelectionButtons';
import { useWorkspace } from '@/store/workspace';
import { importIntoCurrentSpace } from '@/store/spaces';
import { foldedIncludes, foldQuery } from '@/lib/fold';

type Phase =
  | { kind: 'loading' }
  | { kind: 'choose'; items: NotionItem[]; truncated: boolean }
  | { kind: 'running'; opId: string; progress: NotionProgress | null; cancelling: boolean }
  | { kind: 'done'; report: NotionReport };

const NO_ITEMS: NotionItem[] = [];

/**
 * Choix des pages et bases Notion à importer (arbre à cases), puis import avec progression et
 * annulation, et rapport. Une page déjà importée n'est mise à jour qu'après confirmation.
 */
export default function NotionImportDialog({ onClose }: { onClose: () => void }) {
  const t = useT();
  const [phase, setPhase] = useState<Phase>({ kind: 'loading' });
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [expanded, setExpanded] = useState<Set<string>>(new Set());
  const [filter, setFilter] = useState('');
  // Sélecteur étroit : seulement les identifiants, pour marquer les pages déjà importées.
  const pages = useWorkspace((s) => s.pages);
  const imported = useMemo(() => new Set(pages.map((p) => p.id)), [pages]);
  const running = useRef<string | null>(null);
  const close = useRef(onClose);
  useEffect(() => {
    close.current = onClose;
  });

  // Lecture des pages partagées, une fois à l'ouverture.
  useEffect(() => {
    let alive = true;
    searchNotion()
      .then(({ items, truncated }) => alive && setPhase({ kind: 'choose', items, truncated }))
      .catch((error: unknown) => {
        toast(describeError(error), 'error');
        if (alive) close.current();
      });
    return () => {
      alive = false;
    };
  }, []);

  const items = useMemo(() => (phase.kind === 'choose' ? phase.items : NO_ITEMS), [phase]);
  const tree = useMemo(() => notionTree(items), [items]);
  const shown = useMemo(() => {
    const needle = foldQuery(filter);
    // Filtré : une liste à plat des correspondances.
    if (!needle) return tree;
    return items
      .filter((i) => foldedIncludes(i.title, needle))
      .map((item) => ({ item, children: [] }));
  }, [filter, items, tree]);

  // Rappels stables (`useCallback`) : les branches mémorisées de l'arbre ne se redessinent pas.
  const toggle = useCallback(
    (id: string) =>
      setSelected((current) => {
        const next = new Set(current);
        if (next.has(id)) next.delete(id);
        else next.add(id);
        return next;
      }),
    [],
  );
  // Tout cocher : les éléments affichés (ceux du filtre s'il y en a un) ; tout décocher : tout.
  const selectAll = () =>
    setSelected((current) => {
      const next = new Set(current);
      const visit = (list: NotionNode[]) =>
        list.forEach((n) => {
          next.add(n.item.id);
          visit(n.children);
        });
      visit(shown);
      return next;
    });
  const expand = useCallback(
    (id: string) =>
      setExpanded((current) => {
        const next = new Set(current);
        if (next.has(id)) next.delete(id);
        else next.add(id);
        return next;
      }),
    [],
  );

  const start = async () => {
    const chosen = items.filter((i) => selected.has(i.id));
    const already = chosen.filter((i) => imported.has(i.pageId));
    let update: string[] = [];
    if (already.length) {
      const ok = await askConfirm({
        title: t('notion.import.updateTitle', { count: already.length }),
        message: t('notion.import.updateMessage', {
          count: already.length,
          titles: already
            .map((i) =>
              t('notion.import.quoted', { title: i.title || t('notion.import.untitled') }),
            )
            .join(', '),
        }),
        confirmLabel: t('notion.import.update'),
        cancelLabel: t('notion.import.keep', { count: already.length }),
      });
      if (ok) update = already.map((i) => i.pageId);
    }
    const opId = crypto.randomUUID();
    running.current = opId;
    setPhase({ kind: 'running', opId, progress: null, cancelling: false });
    try {
      const report = await importFromNotion(
        {
          opId,
          roots: topSelected(tree, selected).map((i) => ({ id: i.id, object: i.object })),
          update,
          folderTitle: notionFolderTitle(),
        },
        (progress) =>
          setPhase((current) => (current.kind === 'running' ? { ...current, progress } : current)),
      );
      await importIntoCurrentSpace(report.folderId);
      await useWorkspace.getState().refresh(update);
      setPhase({ kind: 'done', report });
    } catch (error) {
      toast(describeError(error), 'error');
      setPhase({ kind: 'choose', items, truncated: false });
    } finally {
      running.current = null;
    }
  };

  const cancel = () => {
    if (phase.kind !== 'running') return;
    setPhase({ ...phase, cancelling: true });
    void cancelNotionImport(phase.opId);
  };

  // Fermée pendant l'import : l'import est interrompu (rien n'est écrit).
  useEffect(() => {
    return () => {
      if (running.current) void cancelNotionImport(running.current);
    };
  }, []);

  if (phase.kind === 'done')
    return (
      <NotionReportDialog
        report={phase.report}
        onClose={onClose}
        onOpen={() => phase.report.folderId && useWorkspace.getState().open(phase.report.folderId)}
      />
    );

  return (
    <Modal
      open
      onClose={phase.kind === 'running' ? cancel : onClose}
      title={t('notion.import.title')}
      className="notion-import"
      resizable="notion-import"
      footer={
        phase.kind === 'running' ? (
          <button className="btn" onClick={cancel} disabled={phase.cancelling}>
            {phase.cancelling ? t('notion.import.cancelling') : t('notion.import.cancel')}
          </button>
        ) : (
          <>
            <span className="notion-import-count" aria-live="polite">
              {t('notion.import.selected', { count: selected.size })}
            </span>
            <button className="btn" onClick={onClose}>
              {t('common.close')}
            </button>
            <button
              className="btn primary"
              onClick={() => void start()}
              disabled={phase.kind !== 'choose' || selected.size === 0}
            >
              {t('notion.import.import')}
            </button>
          </>
        )
      }
    >
      <div className="modal-body">
        {phase.kind === 'loading' && (
          <p className="notion-import-status">
            <Loader2 size={16} className="spin" aria-hidden /> {t('notion.import.loading')}
          </p>
        )}
        {phase.kind === 'running' && (
          <div className="notion-import-status" role="status">
            <p>
              <Loader2 size={16} className="spin" aria-hidden />{' '}
              {phase.progress
                ? t('notion.import.progress', {
                    done: t('notion.import.pagesRead', { count: phase.progress.done }),
                    pending: phase.progress.pending,
                    title: phase.progress.title || t('notion.import.untitled'),
                  })
                : t('notion.import.preparing')}
            </p>
            <progress
              max={phase.progress ? phase.progress.done + phase.progress.pending : 1}
              value={phase.progress?.done ?? 0}
            />
            <p className="hint">{t('notion.import.rateHint')}</p>
          </div>
        )}
        {phase.kind === 'choose' && (
          <>
            <p className="hint">{t('notion.import.chooseHint')}</p>
            <div className="notion-import-toolbar">
              <label className="notion-import-filter">
                <Search size={15} aria-hidden />
                <input
                  className="input"
                  type="search"
                  placeholder={t('notion.import.filter')}
                  aria-label={t('notion.import.filter')}
                  value={filter}
                  onChange={(e) => setFilter(e.target.value)}
                />
              </label>
              <SelectionButtons
                onSelectAll={selectAll}
                onClear={() => setSelected(new Set())}
                disabled={items.length === 0}
                canClear={selected.size > 0}
              />
            </div>
            {items.length === 0 ? (
              <p className="muted">{t('notion.import.empty')}</p>
            ) : (
              <ul className="notion-tree" role="tree" aria-label={t('notion.import.treeLabel')}>
                {shown.map((node) => (
                  <TreeNode
                    key={node.item.id}
                    node={node}
                    depth={0}
                    selected={selected}
                    expanded={expanded}
                    imported={imported}
                    onToggle={toggle}
                    onExpand={expand}
                  />
                ))}
              </ul>
            )}
            {phase.truncated && (
              <p className="hint">{t('notion.import.truncated', { count: 2000 })}</p>
            )}
          </>
        )}
      </div>
    </Modal>
  );
}

interface TreeNodeProps {
  node: NotionNode;
  depth: number;
  selected: Set<string>;
  expanded: Set<string>;
  imported: Set<string>;
  onToggle: (id: string) => void;
  onExpand: (id: string) => void;
}

// Astuce React : `memo` évite de redessiner une branche dont les props n'ont pas changé ; les
// rappels viennent d'un parent stable, les ensembles changent seulement au clic.
const TreeNode = memo(function TreeNode({
  node,
  depth,
  selected,
  expanded,
  imported,
  onToggle,
  onExpand,
}: TreeNodeProps) {
  const t = useT();
  const { item, children } = node;
  const open = expanded.has(item.id);
  const Icon = item.object === 'data_source' ? Database : FileText;
  return (
    <li
      role="treeitem"
      aria-expanded={children.length ? open : undefined}
      aria-selected={selected.has(item.id)}
    >
      <div className="notion-tree-row" style={{ paddingInlineStart: depth * 20 }}>
        {children.length ? (
          <button
            className="icon-btn notion-tree-toggle"
            aria-label={open ? t('notion.import.collapse') : t('notion.import.expand')}
            onClick={() => onExpand(item.id)}
          >
            <ChevronRight size={14} className={open ? 'open' : ''} />
          </button>
        ) : (
          <span className="notion-tree-toggle" aria-hidden />
        )}
        <label>
          <input
            type="checkbox"
            checked={selected.has(item.id)}
            onChange={() => onToggle(item.id)}
          />
          <span className="notion-tree-icon" aria-hidden>
            {item.icon ?? <Icon size={15} />}
          </span>
          <span className="notion-tree-title">{item.title || t('notion.import.untitled')}</span>
          {imported.has(item.pageId) && (
            <span className="connector-badge">{t('notion.import.alreadyImported')}</span>
          )}
        </label>
      </div>
      {open && children.length > 0 && (
        <ul role="group">
          {children.map((child) => (
            <TreeNode
              key={child.item.id}
              node={child}
              depth={depth + 1}
              selected={selected}
              expanded={expanded}
              imported={imported}
              onToggle={onToggle}
              onExpand={onExpand}
            />
          ))}
        </ul>
      )}
    </li>
  );
});
