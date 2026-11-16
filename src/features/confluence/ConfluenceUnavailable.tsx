import { Settings } from 'lucide-react';
import { ConnectorMark } from '@/features/connectors/ConnectorMark';
import { useT } from '@/i18n';
import { connectorsAvailable } from '@/lib/connectors';
import { useConfluence } from '@/lib/confluence';
import { useUiStore } from '@/store/ui';

/**
 * Explique comment rendre Confluence disponible (application, activation, site). `what` : objet
 * déjà traduit (« cette page », `confluence.unavailable.*`).
 */
export function ConfluenceUnavailable({
  what,
  compact = false,
}: {
  what: string;
  compact?: boolean;
}) {
  const t = useT();
  const openSettings = useUiStore((s) => s.openSettings);
  const enabled = useConfluence((s) => s.enabled);
  return (
    <div className={`jira-notice${compact ? ' compact' : ''}`} contentEditable={false}>
      <ConnectorMark id="confluence" size={22} />
      <span>
        {!connectorsAvailable
          ? compact
            ? t('connectors.unavailableReadonly', { product: 'Confluence' })
            : t('confluence.unavailable.desktopOnly')
          : !enabled
            ? t('connectors.enableToShow', { product: 'Confluence', what })
            : t('connectors.addSiteToShow', { product: 'Confluence', what })}
      </span>
      {connectorsAvailable && (
        <button className="btn small" onClick={() => openSettings('connectors')}>
          <Settings size={13} /> {t('connectors.settings')}
        </button>
      )}
    </div>
  );
}
