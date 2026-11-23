import { CornerDownRight, Home } from 'lucide-react';
import { useMemo, useState } from 'react';
import { Modal } from '@/bestiaire/Modal';
import { PageIcon } from '@/components/PageIcon';
import { useT } from '@/i18n';
import type { PageSummary } from '@/lib/types';
import { toast } from '@/store/toasts';
import { useUiStore } from '@/store/ui';
import { useWorkspace } from '@/store/workspace';
import { childrenMap, topLevelSelection } from './tree';

const normalize = (s: string) =>
  s
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .toLowerCase();

/** « Déplacer vers… » : alternative au glisser-déposer, utilisable au doigt. */
const NO_PAGES: PageSummary[] = [];

export function MoveDialog() {
  const t = useT();
  const dialog = useUiStore((s) => (s.dialog?.type === 'move' ? s.dialog : null));
  const pageId = dialog?.pageId ?? null;
  // Fermée, la fenêtre ne suit pas les pages : un enregistrement ne la redessine pas.
  const pages = useWorkspace((s) => (pageId ? s.pages : NO_PAGES));
  const [query, setQuery] = useState('');
  const page = pages.find((p) => p.id === pageId);
  // Pages déplacées (une, ou la sélection de l'arbre) : aucune ne peut recevoir les autres.
  const moved = useMemo(
    () => new Set(dialog?.pageIds?.length ? dialog.pageIds : pageId ? [pageId] : []),
    [dialog, pageId],
  );

  // Destinations à plat, dans l'ordre de l'arborescence, avec leur profondeur : un seul parcours
  // (la page déplacée et ses descendants sont sautés en bloc).
  const all = useMemo(() => {
    const result: { page: PageSummary; depth: number }[] = [];
    if (!pageId) return result;
    const children = childrenMap(pages);
    const walk = (parentId: string | null, depth: number) => {
      for (const p of children.get(parentId) ?? []) {
        if (moved.has(p.id)) continue;
        result.push({ page: p, depth });
        walk(p.id, depth + 1);
      }
    };
    walk(null, 0);
    return result;
  }, [pages, pageId, moved]);
  const destinations = useMemo(() => {
    const q = normalize(query.trim());
    return q
      ? all.filter((d) => normalize(d.page.title).includes(q)).map((d) => ({ ...d, depth: 0 }))
      : all;
  }, [all, query]);

  const close = () => {
    useUiStore.getState().setDialog(null);
    setQuery('');
  };

  const moveTo = (target: PageSummary | null) => {
    if (!page) return;
    // Plusieurs pages : en une transaction, dans l'ordre de l'arbre (sans les descendantes d'une
    // page déplacée, qui la suivent) ; elles vont à la fin de la destination.
    const list = topLevelSelection(useWorkspace.getState().pages, moved);
    void useWorkspace
      .getState()
      .moveMany(
        list.map((p) => p.id),
        target?.id ?? null,
      )
      .then(() =>
        toast(
          target
            ? t('shell.move.movedInto', { title: target.title || t('common.untitled') })
            : t('shell.move.movedToRoot'),
          'success',
        ),
      );
    close();
  };

  return (
    <Modal
      open={!!page}
      onClose={close}
      title={
        moved.size > 1
          ? t('shell.move.titleMany', { count: moved.size })
          : t('shell.move.title', { title: page?.title || t('common.untitled') })
      }
      className="move-dialog"
    >
      <div className="modal-body">
        <input
          className="input"
          autoFocus
          placeholder={t('shell.move.search')}
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
        <div className="destination-list">
          <button
            className="menu-item"
            disabled={moved.size === 1 && page?.parentId === null}
            onClick={() => moveTo(null)}
          >
            <span className="menu-icon">
              <Home size={15} />
            </span>
            <span className="label">{t('shell.move.root')}</span>
          </button>
          {destinations.map(({ page: target, depth }) => (
            <button
              key={target.id}
              className="menu-item"
              disabled={moved.size === 1 && page?.parentId === target.id}
              style={{ paddingLeft: 8 + depth * 16 }}
              onClick={() => moveTo(target)}
            >
              {depth > 0 && <CornerDownRight size={12} className="faint" />}
              <PageIcon kind={target.kind} icon={target.icon} size={15} />
              <span className="label">{target.title || t('common.untitled')}</span>
            </button>
          ))}
        </div>
      </div>
    </Modal>
  );
}
