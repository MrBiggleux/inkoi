import { FolderSearch, Plus } from 'lucide-react';
import { memo, useEffect } from 'react';
import { useT } from '@/i18n';
import { useLibrary } from '@/store/library';
import { useSmartFolderPages, useSmartFolders } from '@/store/smartFolders';
import { useUiStore } from '@/store/ui';
import type { SmartFolder } from './model';
import './smartFolders.css';

/**
 * Dossiers intelligents dans la barre latérale (#99) : un clic ouvre la bibliothèque filtrée.
 * Le nombre de pages suit les modifications en direct.
 */
export function SmartFolderList() {
  const t = useT();
  const folders = useSmartFolders((s) => s.folders);
  const loaded = useSmartFolders((s) => s.loaded);
  useEffect(() => {
    if (!loaded) void useSmartFolders.getState().load();
  }, [loaded]);
  if (!folders.length) return null;
  return (
    <section className="smart-list" aria-labelledby="smart-list-title">
      <header>
        <h3 id="smart-list-title">{t('smartFolders.title')}</h3>
        <button
          type="button"
          className="icon-btn small"
          title={t('smartFolders.createLabel')}
          aria-label={t('smartFolders.createLabel')}
          onClick={() => useSmartFolders.getState().edit('new')}
        >
          <Plus size={14} />
        </button>
      </header>
      <ul>
        {folders.map((folder) => (
          <SmartFolderRow key={folder.id} folder={folder} />
        ))}
      </ul>
    </section>
  );
}

const SmartFolderRow = memo(function SmartFolderRow({ folder }: { folder: SmartFolder }) {
  const pages = useSmartFolderPages(folder);
  const active = useLibrary((s) => s.smartFolder === folder.id);
  const view = useUiStore((s) => s.view);
  return (
    <li>
      <button
        type="button"
        className={`smart-row${active && view === 'library' ? ' active' : ''}`}
        aria-current={active && view === 'library' ? 'page' : undefined}
        onClick={() => {
          useLibrary.getState().setSmartFolder(folder.id);
          useUiStore.getState().showLibrary();
        }}
      >
        <FolderSearch size={15} aria-hidden />
        <span className="smart-name">{folder.name}</span>
        <span className="smart-count">{pages?.length ?? '…'}</span>
      </button>
    </li>
  );
});
