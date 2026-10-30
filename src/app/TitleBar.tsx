import { ChevronRight, Moon, PanelLeft, Plus, Search, Settings, Sun } from 'lucide-react';
import { Fragment } from 'react';
import { useAnchor } from '@/components/Popover';
import { PageIcon } from '@/components/PageIcon';
import { isDemo, modKey } from '@/lib/platform';
import { useThemeStore } from '@/store/theme';
import { useUiStore } from '@/store/ui';
import { ancestorsOf, useWorkspace } from '@/store/workspace';
import { NewPageMenu } from './NewPageMenu';

export function TitleBar() {
  const { pages, currentId, open } = useWorkspace();
  const { toggleSidebar, setPaletteOpen, openSettings } = useUiStore();
  const { theme, toggleDark } = useThemeStore();
  const newMenu = useAnchor();
  const path = currentId ? ancestorsOf(pages, currentId) : [];

  return (
    <header className="titlebar">
      <button
        className="icon-btn"
        onClick={toggleSidebar}
        title={`Barre latérale (${modKey} + \\)`}
      >
        <PanelLeft size={17} />
      </button>
      <div className="brand">
        <img src="/icon.svg" alt="" />
        <span>Notylus</span>
        {isDemo && (
          <span
            className="demo-badge"
            title="Version de démonstration : tout est simulé et se perd au rechargement"
          >
            Démo
          </span>
        )}
      </div>
      <nav className="breadcrumb" aria-label="Emplacement">
        {path.map((page, index) => (
          <Fragment key={page.id}>
            {index > 0 && <ChevronRight size={14} className="faint" />}
            <button
              className={`crumb${index === path.length - 1 ? ' current' : ''}`}
              onClick={() => open(page.id)}
            >
              <PageIcon kind={page.kind} icon={page.icon} size={14} />
              <span>{page.title || 'Sans titre'}</span>
            </button>
          </Fragment>
        ))}
      </nav>
      <div className="spacer" />
      <button className="search-trigger" onClick={() => setPaletteOpen(true)}>
        <Search size={14} />
        <span>Rechercher</span>
        <kbd className="kbd">{modKey} K</kbd>
      </button>
      <button className="btn primary new-btn" onClick={newMenu.toggle}>
        <Plus size={15} />
        <span>Nouveau</span>
      </button>
      <NewPageMenu anchor={newMenu.anchor} onClose={newMenu.close} />
      <button
        className="icon-btn"
        onClick={toggleDark}
        title={theme.dark ? 'Thème clair' : 'Thème sombre'}
      >
        {theme.dark ? <Sun size={16} /> : <Moon size={16} />}
      </button>
      <button className="icon-btn hide-mobile" onClick={() => openSettings()} title="Réglages">
        <Settings size={16} />
      </button>
    </header>
  );
}
