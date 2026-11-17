import { CalendarCheck, Files, LayoutTemplate, Search, Settings, Trash2 } from 'lucide-react';
import { useT } from '@/i18n';
import { SyncIndicator } from '@/features/sync/SyncIndicator';
import { useAgenda } from '@/store/agenda';
import { useUiStore } from '@/store/ui';
import { shortcutText } from '@/lib/shortcuts';

/** Barre verticale d'icônes : panneaux latéraux et accès rapides. */
export function ActivityBar() {
  const t = useT();
  const {
    sidebarOpen,
    sidePanel,
    showPanel,
    setPaletteOpen,
    setTemplatesOpen,
    setTrashOpen,
    openSettings,
  } = useUiStore();
  const urgent = useAgenda((s) => s.urgentCount);

  const panelButton = (
    panel: 'pages' | 'agenda',
    title: string,
    Icon: typeof Files,
    badge?: number,
  ) => (
    <button
      className={`activity-btn${sidebarOpen && sidePanel === panel ? ' active' : ''}`}
      title={title}
      onClick={() => showPanel(panel)}
    >
      <Icon size={19} />
      {!!badge && <span className="badge">{badge > 99 ? '99+' : badge}</span>}
    </button>
  );

  return (
    <nav className="activity-bar" aria-label={t('shell.activityBar.panels')}>
      {panelButton('pages', t('shell.activityBar.pages'), Files)}
      {panelButton('agenda', t('shell.activityBar.agenda'), CalendarCheck, urgent)}
      <button
        className="activity-btn"
        title={t('shell.activityBar.templates')}
        onClick={() => setTemplatesOpen(true)}
      >
        <LayoutTemplate size={19} />
      </button>
      <button
        className="activity-btn"
        title={t('shell.activityBar.search', { shortcut: shortcutText('palette', t) })}
        onClick={() => setPaletteOpen(true)}
      >
        <Search size={19} />
      </button>
      <div className="spacer" />
      <SyncIndicator />
      <button
        className="activity-btn"
        title={t('trash.title')}
        aria-label={t('trash.open')}
        onClick={() => setTrashOpen(true)}
      >
        <Trash2 size={19} />
      </button>
      <button
        className="activity-btn"
        title={t('shell.activityBar.settings')}
        onClick={() => openSettings()}
      >
        <Settings size={19} />
      </button>
    </nav>
  );
}
