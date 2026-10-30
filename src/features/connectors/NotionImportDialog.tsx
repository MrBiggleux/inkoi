import { ChevronRight, Database, FileText, Loader2, Search } from 'lucide-react';
import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { askConfirm } from '@/bestiaire/confirm';
import { Modal } from '@/bestiaire/Modal';
import { NotionReportDialog } from '@/features/settings/NotionReportDialog';
import { describeError } from '@/lib/backend';
import {
  cancelNotionImport,
  importFromNotion,
  notionTree,
  searchNotion,
  type NotionItem,
  type NotionNode,
  type NotionProgress,
} from '@/lib/notion';
import { notionFolderTitle, type NotionReport } from '@/lib/notionImport';
import { toast } from '@/store/toasts';
import { useWorkspace } from '@/store/workspace';

type Phase =
  | { kind: 'loading' }
  | { kind: 'choose'; items: NotionItem[]; truncated: boolean }
  | { kind: 'running'; opId: string; progress: NotionProgress | null; cancelling: boolean }
  | { kind: 'done'; report: NotionReport };

const NO_ITEMS: NotionItem[] = [];

const count = (n: number, one: string, many: string) => `${n} ${n > 1 ? many : one}`;

/**
 * Choix des pages et bases Notion à importer (arbre à cases), puis import avec progression et
 * annulation, et rapport. Une page déjà importée n'est mise à jour qu'après confirmation.
 */
export default function NotionImportDialog({ onClose }: { onClose: () => void }) {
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
    const needle = filter.trim().toLowerCase();
    // Filtré : une liste à plat des correspondances.
    if (!needle) return tree;
    return items
      .filter((i) => i.title.toLowerCase().includes(needle))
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
        title: `Mettre à jour ${count(already.length, 'page déjà importée', 'pages déjà importées')} ?`,
        message: `${already.map((i) => `« ${i.title || 'Sans titre'} »`).join(', ')} : ${
          already.length > 1
            ? 'leur titre et leur contenu seront remplacés par la version actuelle de Notion. Sinon, elles restent telles quelles.'
            : 'son titre et son contenu seront remplacés par la version actuelle de Notion. Sinon, elle reste telle quelle.'
        }`,
        confirmLabel: 'Mettre à jour',
        cancelLabel: already.length > 1 ? 'Les garder telles quelles' : 'La garder telle quelle',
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
          roots: chosen.map((i) => ({ id: i.id, object: i.object })),
          update,
          folderTitle: notionFolderTitle(),
        },
        (progress) =>
          setPhase((current) => (current.kind === 'running' ? { ...current, progress } : current)),
      );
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
      title="Importer depuis Notion"
      className="notion-import"
      resizable="notion-import"
      footer={
        phase.kind === 'running' ? (
          <button className="btn" onClick={cancel} disabled={phase.cancelling}>
            {phase.cancelling ? 'Annulation…' : 'Annuler l’import'}
          </button>
        ) : (
          <>
            <span className="notion-import-count" aria-live="polite">
              {count(selected.size, 'élément choisi', 'éléments choisis')}
            </span>
            <button className="btn" onClick={onClose}>
              Fermer
            </button>
            <button
              className="btn primary"
              onClick={() => void start()}
              disabled={phase.kind !== 'choose' || selected.size === 0}
            >
              Importer
            </button>
          </>
        )
      }
    >
      <div className="modal-body">
        {phase.kind === 'loading' && (
          <p className="notion-import-status">
            <Loader2 size={16} className="spin" aria-hidden /> Lecture des pages partagées…
          </p>
        )}
        {phase.kind === 'running' && (
          <div className="notion-import-status" role="status">
            <p>
              <Loader2 size={16} className="spin" aria-hidden />{' '}
              {phase.progress
                ? `${count(phase.progress.done, 'page lue', 'pages lues')}, ${phase.progress.pending} en attente — ${phase.progress.title || 'Sans titre'}`
                : 'Préparation…'}
            </p>
            <progress
              max={phase.progress ? phase.progress.done + phase.progress.pending : 1}
              value={phase.progress?.done ?? 0}
            />
            <p className="hint">
              Notion limite le débit à 3 requêtes par seconde : un grand espace prend quelques
              minutes. Les fichiers sont téléchargés au fil de la lecture. Rien n'est écrit avant la
              fin, et l'annulation n'en laisse aucune trace.
            </p>
          </div>
        )}
        {phase.kind === 'choose' && (
          <>
            <p className="hint">
              Cochez des pages ou des bases : leurs sous-pages et leurs bases suivent. Seules les
              pages partagées avec l'intégration apparaissent ici.
            </p>
            <label className="notion-import-filter">
              <Search size={15} aria-hidden />
              <input
                className="input"
                type="search"
                placeholder="Filtrer par titre"
                aria-label="Filtrer par titre"
                value={filter}
                onChange={(e) => setFilter(e.target.value)}
              />
            </label>
            {items.length === 0 ? (
              <p className="muted">
                Aucune page partagée : dans Notion, ajoutez l'intégration aux pages voulues (⋯ ›
                Connexions).
              </p>
            ) : (
              <ul className="notion-tree" role="tree" aria-label="Pages Notion partagées">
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
              <p className="hint">Plus de 2 000 éléments : filtrez pour trouver les autres.</p>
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
            aria-label={open ? 'Replier' : 'Déplier'}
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
          <span className="notion-tree-title">{item.title || 'Sans titre'}</span>
          {imported.has(item.pageId) && <span className="connector-badge">Déjà importée</span>}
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
