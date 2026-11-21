import {
  ChevronRight,
  CircleHelp,
  Moon,
  PanelLeft,
  Plus,
  Search,
  Settings,
  Sparkles,
  Sun,
} from 'lucide-react';
import { Fragment } from 'react';
import { PanelsMenu } from '@/bestiaire/Dock';
import { panelShown } from '@/bestiaire/docking';
import { NotificationCenter } from '@/components/NotificationCenter';
import { SyncIndicator } from '@/features/sync/SyncIndicator';
import { UpdateBadge } from '@/features/updates/UpdateBadge';
import { useAnchor } from '@/components/Popover';
import { PageIcon } from '@/components/PageIcon';
import { useT } from '@/i18n';
import { isDemo } from '@/lib/platform';
import { useHelp } from '@/store/help';
import { useShallow } from 'zustand/react/shallow';
import type { PageSummary } from '@/lib/types';
import { useThemeStore } from '@/store/theme';
import { toggleSidebar, useUiStore } from '@/store/ui';
import { PANEL_IDS, useLayout } from '@/store/layout';
import { ancestorsOf, useWorkspace } from '@/store/workspace';
import { NewPageMenu } from './NewPageMenu';
import { shortcutText } from '@/lib/shortcuts';

const NO_PATH: PageSummary[] = [];

export function TitleBar() {
  const t = useT();
  // Sélecteurs étroits : la barre ne se redessine que si le chemin de la page ouverte ou le mode
  // sombre change, pas à chaque enregistrement d'une page.
  const currentId = useWorkspace((s) => s.currentId);
  const path = useWorkspace(
    useShallow((s) => (currentId ? ancestorsOf(s.pages, currentId) : NO_PATH)),
  );
  const dark = useThemeStore((s) => s.theme.dark);
  const { open } = useWorkspace.getState();
  const { setPaletteOpen, openSettings } = useUiStore.getState();
  const { toggleDark } = useThemeStore.getState();
  // Astuce React : un sélecteur qui rend un booléen ne redessine la barre que s'il change.
  const assistantShown = useLayout((s) => panelShown(s.docking, 'assistant'));
  const newMenu = useAnchor();

  return (
    <header className="titlebar">
      <button
        type="button"
        className="icon-btn"
        onClick={toggleSidebar}
        title={t('shell.titleBar.sidebar', { shortcut: shortcutText('sidebar', t) })}
        aria-label={t('shell.titleBar.sidebar', { shortcut: shortcutText('sidebar', t) })}
      >
        <PanelLeft size={17} />
      </button>
      <div className="brand">
        <img src="/icon.svg" alt="" />
        <span>Inkoi</span>
        {isDemo && (
          <span className="demo-badge" title={t('shell.titleBar.demoHint')}>
            {t('shell.titleBar.demo')}
          </span>
        )}
      </div>
      <nav className="breadcrumb" aria-label={t('shell.titleBar.breadcrumb')}>
        {path.map((page, index) => (
          <Fragment key={page.id}>
            {index > 0 && <ChevronRight size={14} className="faint" />}
            <button
              className={`crumb${index === path.length - 1 ? ' current' : ''}`}
              onClick={() => open(page.id)}
            >
              <PageIcon kind={page.kind} icon={page.icon} size={14} />
              <span>{page.title || t('common.untitled')}</span>
            </button>
          </Fragment>
        ))}
      </nav>
      <div className="spacer" />
      <button className="search-trigger" onClick={() => setPaletteOpen(true)}>
        <Search size={14} />
        <span>{t('shell.titleBar.search')}</span>
        <kbd className="kbd">{shortcutText('palette', t)}</kbd>
      </button>
      <button className="btn primary new-btn" onClick={newMenu.toggle}>
        <Plus size={15} />
        <span>{t('shell.titleBar.new')}</span>
      </button>
      <NewPageMenu anchor={newMenu.anchor} onClose={newMenu.close} />
      <UpdateBadge />
      <SyncIndicator />
      <NotificationCenter />
      <PanelsMenu order={PANEL_IDS} />
      <button
        type="button"
        className={`icon-btn${assistantShown ? ' active' : ''}`}
        onClick={() => {
          const layout = useLayout.getState();
          if (assistantShown) layout.hide('assistant');
          else layout.show('assistant');
        }}
        title={t('shell.titleBar.assistant')}
        aria-label={t('shell.titleBar.assistant')}
        aria-pressed={assistantShown}
      >
        <Sparkles size={16} />
      </button>
      <button
        type="button"
        className="icon-btn"
        onClick={() => useHelp.getState().show()}
        title={t('shell.titleBar.help', { shortcut: shortcutText('help', t) })}
        aria-label={t('shell.titleBar.help', { shortcut: shortcutText('help', t) })}
      >
        <CircleHelp size={16} />
      </button>
      <button
        className="icon-btn"
        onClick={toggleDark}
        title={dark ? t('shell.titleBar.lightTheme') : t('shell.titleBar.darkTheme')}
      >
        {dark ? <Sun size={16} /> : <Moon size={16} />}
      </button>
      <button
        className="icon-btn hide-mobile"
        onClick={() => openSettings()}
        title={t('shell.titleBar.settings')}
      >
        <Settings size={16} />
      </button>
    </header>
  );
}
