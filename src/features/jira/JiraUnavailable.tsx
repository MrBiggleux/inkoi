import { Settings } from 'lucide-react';
import { useT } from '@/i18n';
import { connectorsAvailable } from '@/lib/connectors';
import { useJira } from '@/lib/jira';
import { useUiStore } from '@/store/ui';
import { TypeIcon } from './JiraCard';

/**
 * Explique comment rendre Jira disponible (application, activation, site). `what` : objet
 * déjà traduit (« ce ticket », `jira.unavailable.*`).
 */
export function JiraUnavailable({ what, compact = false }: { what: string; compact?: boolean }) {
  const t = useT();
  const openSettings = useUiStore((s) => s.openSettings);
  const enabled = useJira((s) => s.enabled);
  return (
    <div className={`jira-notice${compact ? ' compact' : ''}`} contentEditable={false}>
      <TypeIcon name="task" />
      <span>
        {!connectorsAvailable
          ? compact
            ? t('connectors.unavailableReadonly', { product: 'Jira' })
            : t('jira.unavailable.desktopOnly')
          : !enabled
            ? t('connectors.enableToShow', { product: 'Jira', what })
            : t('connectors.addSiteToShow', { product: 'Jira', what })}
      </span>
      {connectorsAvailable && (
        <button className="btn small" onClick={() => openSettings('connectors')}>
          <Settings size={13} /> {t('connectors.settings')}
        </button>
      )}
    </div>
  );
}
