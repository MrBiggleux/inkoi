import { CircleHelp, Moon, PanelLeft, Plus, Search, Settings, Sparkles, Sun } from 'lucide-react';
import { PanelsMenu } from '@/bestiaire/Dock';
import { panelShown } from '@/bestiaire/docking';
import { NotificationCenter } from '@/components/NotificationCenter';
import { SyncIndicator } from '@/features/sync/SyncIndicator';
import { UpdateBadge } from '@/features/updates/UpdateBadge';
import { useAnchor } from '@/components/Popover';
import { useT } from '@/i18n';
import { isDemo } from '@/lib/platform';
import { useHelp } from '@/store/help';
import { useThemeStore } from '@/store/theme';
import { toggleSidebar, useUiStore } from '@/store/ui';
import { PANEL_IDS, useLayout } from '@/store/layout';
import { NewPageMenu } from './NewPageMenu';
import { TabBar } from './TabBar';
import { shortcutText } from '@/lib/shortcuts';

/**
 * Seule barre du haut de la fenêtre (ADR 0019 §2) : les onglets des pages y sont, entre la marque
 * et la recherche. Le fil d'Ariane est dans l'en-tête de la page (`PageHeader`).
 */
export function TitleBar() {
  const t = useT();
  // Sélecteurs étroits : la barre ne se redessine que si le mode sombre ou l'état d'un panneau
  // change ; les onglets ont leurs propres sélecteurs (`TabBar`).
  const dark = useThemeStore((s) => s.theme.dark);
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
      <TabBar />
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
        className="icon-btn hide-touch-narrow"
        onClick={() => useHelp.getState().show()}
        title={t('shell.titleBar.help', { shortcut: shortcutText('help', t) })}
        aria-label={t('shell.titleBar.help', { shortcut: shortcutText('help', t) })}
      >
        <CircleHelp size={16} />
      </button>
      <button
        className="icon-btn hide-touch-narrow"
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
