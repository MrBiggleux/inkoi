import { CalendarCheck, Files, LayoutTemplate, Search, Settings, Trash2 } from 'lucide-react';
import { useT } from '@/i18n';
import { SyncIndicator } from '@/features/sync/SyncIndicator';
import { modKey } from '@/lib/platform';
import { useAgenda } from '@/store/agenda';
import { useUiStore } from '@/store/ui';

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
    <nav className="activity-bar" aria-label="Panneaux">
      {panelButton('pages', 'Pages et dossiers', Files)}
      {panelButton('agenda', 'Tâches et rappels', CalendarCheck, urgent)}
      <button className="activity-btn" title="Modèles" onClick={() => setTemplatesOpen(true)}>
        <LayoutTemplate size={19} />
      </button>
      <button
        className="activity-btn"
        title={`Rechercher (${modKey} + K)`}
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
      <button className="activity-btn" title="Réglages" onClick={() => openSettings()}>
        <Settings size={19} />
      </button>
    </nav>
  );
}
