import { BookOpen, ChevronRight, Folder, Layers, Loader2 } from 'lucide-react';
import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Modal } from '@/bestiaire/Modal';
import { NotionReportDialog } from '@/features/settings/NotionReportDialog';
import { describeError, useT } from '@/i18n';
import type { NotionReport } from '@/lib/notionImport';
import {
  buildOneNoteTree,
  cancelOneNoteImport,
  importFromOneNote,
  oneNoteFolderTitle,
  oneNoteTree,
  sectionsUnder,
  type OneNoteNode,
  type OneNoteProgress,
  type OneNoteTreeNode,
} from '@/lib/onenote';
import { toast } from '@/store/toasts';
import { SelectionButtons } from './SelectionButtons';
import { useWorkspace } from '@/store/workspace';
import { importIntoCurrentSpace } from '@/store/spaces';

type Phase =
  | { kind: 'loading' }
  | { kind: 'choose'; nodes: OneNoteNode[] }
  | { kind: 'running'; opId: string; progress: OneNoteProgress | null; cancelling: boolean }
  | { kind: 'done'; report: NotionReport };

const NO_NODES: OneNoteNode[] = [];
const ICONS = { notebook: BookOpen, sectionGroup: Layers, section: Folder };

/**
 * Choix des sections OneNote à importer (arbre à cases : un carnet ou un groupe coche ses
 * sections), puis import avec progression et annulation, et rapport (#299).
 */
export default function OneNoteImportDialog({ onClose }: { onClose: () => void }) {
  const t = useT();
  const [phase, setPhase] = useState<Phase>({ kind: 'loading' });
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [expanded, setExpanded] = useState<Set<string>>(new Set());
  const running = useRef<string | null>(null);
  const close = useRef(onClose);
  useEffect(() => {
    close.current = onClose;
  });

  useEffect(() => {
    let alive = true;
    oneNoteTree()
      .then((nodes) => {
        if (!alive) return;
        setPhase({ kind: 'choose', nodes });
        // Carnets dépliés d'emblée : leurs sections sont visibles.
        setExpanded(new Set(nodes.filter((n) => n.kind === 'notebook').map((n) => n.id)));
      })
      .catch((error: unknown) => {
        toast(describeError(error), 'error');
        if (alive) close.current();
      });
    return () => {
      alive = false;
    };
  }, []);

  const nodes = phase.kind === 'choose' ? phase.nodes : NO_NODES;
  const tree = useMemo(() => buildOneNoteTree(nodes), [nodes]);

  // Cocher un carnet ou un groupe coche (ou décoche) toutes ses sections.
  const toggle = useCallback(
    (entry: OneNoteTreeNode) =>
      setSelected((current) => {
        const ids = sectionsUnder(entry);
        const all = ids.length > 0 && ids.every((id) => current.has(id));
        const next = new Set(current);
        for (const id of ids) {
          if (all) next.delete(id);
          else next.add(id);
        }
        return next;
      }),
    [],
  );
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
    const opId = crypto.randomUUID();
    running.current = opId;
    setPhase({ kind: 'running', opId, progress: null, cancelling: false });
    try {
      const report = await importFromOneNote(
        { opId, nodes, sections: [...selected], folderTitle: oneNoteFolderTitle() },
        (progress) =>
          setPhase((current) => (current.kind === 'running' ? { ...current, progress } : current)),
      );
      await importIntoCurrentSpace(report.folderId);
      await useWorkspace.getState().refresh([]);
      setPhase({ kind: 'done', report });
    } catch (error) {
      toast(describeError(error), 'error');
      setPhase({ kind: 'choose', nodes });
    } finally {
      running.current = null;
    }
  };

  const cancel = () => {
    if (phase.kind !== 'running') return;
    setPhase({ ...phase, cancelling: true });
    void cancelOneNoteImport(phase.opId);
  };

  useEffect(() => {
    return () => {
      if (running.current) void cancelOneNoteImport(running.current);
    };
  }, []);

  if (phase.kind === 'done')
    return (
      <NotionReportDialog
        report={phase.report}
        title={t('onenote.import.title')}
        onClose={onClose}
        onOpen={() => phase.report.folderId && useWorkspace.getState().open(phase.report.folderId)}
      />
    );

  return (
    <Modal
      open
      onClose={phase.kind === 'running' ? cancel : onClose}
      title={t('onenote.import.title')}
      className="notion-import"
      resizable="onenote-import"
      footer={
        phase.kind === 'running' ? (
          <button className="btn" onClick={cancel} disabled={phase.cancelling}>
            {phase.cancelling ? t('onenote.import.cancelling') : t('onenote.import.cancel')}
          </button>
        ) : (
          <>
            <span className="notion-import-count" aria-live="polite">
              {t('onenote.import.selected', { count: selected.size })}
            </span>
            <button className="btn" onClick={onClose}>
              {t('common.close')}
            </button>
            <button
              className="btn primary"
              onClick={() => void start()}
              disabled={phase.kind !== 'choose' || selected.size === 0}
            >
              {t('onenote.import.import')}
            </button>
          </>
        )
      }
    >
      <div className="modal-body">
        {phase.kind === 'loading' && (
          <p className="notion-import-status">
            <Loader2 size={16} className="spin" aria-hidden /> {t('onenote.import.loading')}
          </p>
        )}
        {phase.kind === 'running' && (
          <div className="notion-import-status" role="status">
            <p>
              <Loader2 size={16} className="spin" aria-hidden />{' '}
              {phase.progress
                ? t('onenote.import.progress', {
                    done: t('onenote.import.pagesRead', { count: phase.progress.done }),
                    pending: phase.progress.pending,
                    title: phase.progress.title || t('onenote.import.untitled'),
                  })
                : t('onenote.import.preparing')}
            </p>
            <progress
              max={phase.progress ? phase.progress.done + phase.progress.pending : 1}
              value={phase.progress?.done ?? 0}
            />
            <p className="hint">{t('onenote.import.rateHint')}</p>
          </div>
        )}
        {phase.kind === 'choose' && (
          <>
            <p className="hint">{t('onenote.import.chooseHint')}</p>
            <div className="notion-import-toolbar">
              <SelectionButtons
                onSelectAll={() => setSelected(new Set(tree.flatMap(sectionsUnder)))}
                onClear={() => setSelected(new Set())}
                disabled={nodes.length === 0}
                canClear={selected.size > 0}
              />
            </div>
            {nodes.length === 0 ? (
              <p className="muted">{t('onenote.import.empty')}</p>
            ) : (
              <ul className="notion-tree" role="tree" aria-label={t('onenote.import.treeLabel')}>
                {tree.map((entry) => (
                  <TreeNode
                    key={entry.node.id}
                    entry={entry}
                    depth={0}
                    selected={selected}
                    expanded={expanded}
                    onToggle={toggle}
                    onExpand={expand}
                  />
                ))}
              </ul>
            )}
          </>
        )}
      </div>
    </Modal>
  );
}

interface TreeNodeProps {
  entry: OneNoteTreeNode;
  depth: number;
  selected: Set<string>;
  expanded: Set<string>;
  onToggle: (entry: OneNoteTreeNode) => void;
  onExpand: (id: string) => void;
}

const TreeNode = memo(function TreeNode({
  entry,
  depth,
  selected,
  expanded,
  onToggle,
  onExpand,
}: TreeNodeProps) {
  const t = useT();
  const { node, children } = entry;
  const open = expanded.has(node.id);
  const Icon = ICONS[node.kind];
  const sections = sectionsUnder(entry);
  const count = sections.filter((id) => selected.has(id)).length;
  const checked = sections.length > 0 && count === sections.length;
  return (
    <li role="treeitem" aria-expanded={children.length ? open : undefined} aria-selected={checked}>
      <div className="notion-tree-row" style={{ paddingInlineStart: depth * 20 }}>
        {children.length ? (
          <button
            className="icon-btn notion-tree-toggle"
            aria-label={open ? t('onenote.import.collapse') : t('onenote.import.expand')}
            onClick={() => onExpand(node.id)}
          >
            <ChevronRight size={14} className={open ? 'open' : ''} />
          </button>
        ) : (
          <span className="notion-tree-toggle" aria-hidden />
        )}
        <label>
          <input
            type="checkbox"
            checked={checked}
            disabled={sections.length === 0}
            // Coché en partie : état intermédiaire, annoncé aux lecteurs d'écran.
            ref={(el) => {
              if (el) el.indeterminate = count > 0 && !checked;
            }}
            onChange={() => onToggle(entry)}
          />
          <span className="notion-tree-icon" aria-hidden>
            <Icon size={15} />
          </span>
          <span className="notion-tree-title">{node.title || t('onenote.import.untitled')}</span>
          <span className="sr-only">{t(`onenote.import.${node.kind}`)}</span>
        </label>
      </div>
      {open && children.length > 0 && (
        <ul role="group">
          {children.map((child) => (
            <TreeNode
              key={child.node.id}
              entry={child}
              depth={depth + 1}
              selected={selected}
              expanded={expanded}
              onToggle={onToggle}
              onExpand={onExpand}
            />
          ))}
        </ul>
      )}
    </li>
  );
});
