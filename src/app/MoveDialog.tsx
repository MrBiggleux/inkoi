import { CornerDownRight, Home } from 'lucide-react';
import { useMemo, useState } from 'react';
import { Modal } from '@/bestiaire/Modal';
import { PageIcon } from '@/components/PageIcon';
import { useT } from '@/i18n';
import type { PageSummary } from '@/lib/types';
import { toast } from '@/store/toasts';
import { useUiStore } from '@/store/ui';
import { childrenOf, isSelfOrDescendant, useWorkspace } from '@/store/workspace';

const normalize = (s: string) =>
  s
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .toLowerCase();

/** « Déplacer vers… » : alternative au glisser-déposer, utilisable au doigt. */
export function MoveDialog() {
  const t = useT();
  const { dialog, setDialog } = useUiStore();
  const { pages, move } = useWorkspace();
  const [query, setQuery] = useState('');
  const pageId = dialog?.type === 'move' ? dialog.pageId : null;
  const page = pages.find((p) => p.id === pageId);

  // Destinations à plat, dans l'ordre de l'arborescence, avec leur profondeur.
  const destinations = useMemo(() => {
    const result: { page: PageSummary; depth: number }[] = [];
    const walk = (parentId: string | null, depth: number) => {
      for (const p of childrenOf(pages, parentId)) {
        if (pageId && isSelfOrDescendant(pages, pageId, p.id)) continue;
        result.push({ page: p, depth });
        walk(p.id, depth + 1);
      }
    };
    walk(null, 0);
    const q = normalize(query.trim());
    return q
      ? result.filter((d) => normalize(d.page.title).includes(q)).map((d) => ({ ...d, depth: 0 }))
      : result;
  }, [pages, pageId, query]);

  const close = () => {
    setDialog(null);
    setQuery('');
  };

  const moveTo = (target: PageSummary | null) => {
    if (!page) return;
    void move(page.id, target?.id ?? null).then(() =>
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
      title={t('shell.move.title', { title: page?.title || t('common.untitled') })}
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
            disabled={page?.parentId === null}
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
              disabled={page?.parentId === target.id}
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
