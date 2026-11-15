import { FolderPlus, Plus } from 'lucide-react';
import { motion } from 'motion/react';
import { PageIcon } from '@/components/PageIcon';
import { KIND_INFO } from '@/components/kinds';
import { useAnchor } from '@/components/Popover';
import { useT } from '@/i18n';
import { relativeTime } from '@/lib/time';
import type { Page } from '@/lib/types';
import { childrenOf, useWorkspace } from '@/store/workspace';
import { NewPageMenu } from './NewPageMenu';

/** Contenu d'un dossier : ses pages sous forme de cartes. */
export function FolderView({ page }: { page: Page }) {
  const t = useT();
  const { pages, open, create } = useWorkspace();
  const addMenu = useAnchor();
  const children = childrenOf(pages, page.id);

  return (
    <div className="folder-view">
      <div className="folder-toolbar">
        <span className="muted">{t('shell.folderView.items', { count: children.length })}</span>
        <div className="spacer" />
        <button className="btn" onClick={() => void create('folder', page.id)}>
          <FolderPlus size={15} /> {t('shell.folderView.subfolder')}
        </button>
        <button className="btn primary" onClick={addMenu.toggle}>
          <Plus size={15} /> {t('shell.folderView.add')}
        </button>
        <NewPageMenu anchor={addMenu.anchor} onClose={addMenu.close} parentId={page.id} />
      </div>
      {children.length === 0 ? (
        <div className="folder-empty">
          <PageIcon kind="folder" size={40} />
          <p>{t('shell.folderView.empty')}</p>
          <p className="muted">{t('shell.folderView.emptyHint')}</p>
        </div>
      ) : (
        <div className="card-grid">
          {children.map((child, index) => (
            <motion.button
              key={child.id}
              className="page-card"
              onClick={() => open(child.id)}
              initial={{ opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ delay: index * 0.025 }}
            >
              <span className={`page-card-icon kind-bg-${child.kind}`}>
                <PageIcon kind={child.kind} icon={child.icon} size={22} />
              </span>
              <strong>{child.title || t('common.untitled')}</strong>
              <small className="muted">
                {KIND_INFO[child.kind].label} · {relativeTime(child.updatedAt)}
              </small>
            </motion.button>
          ))}
        </div>
      )}
    </div>
  );
}
