import { Settings } from 'lucide-react';
import { ConnectorMark } from '@/features/connectors/ConnectorMark';
import { connectorsAvailable } from '@/lib/connectors';
import { useConfluence } from '@/lib/confluence';
import { useUiStore } from '@/store/ui';

/** Explique comment rendre Confluence disponible (application, activation, site). */
export function ConfluenceUnavailable({
  what,
  compact = false,
}: {
  what: string;
  compact?: boolean;
}) {
  const openSettings = useUiStore((s) => s.openSettings);
  const enabled = useConfluence((s) => s.enabled);
  return (
    <div className={`jira-notice${compact ? ' compact' : ''}`} contentEditable={false}>
      <ConnectorMark id="confluence" size={22} />
      <span>
        {!connectorsAvailable
          ? compact
            ? 'Dernière version enregistrée : Confluence se met à jour dans l’application de bureau et mobile.'
            : "Les pages Confluence s'affichent dans l'application de bureau et mobile."
          : !enabled
            ? `Activez le connecteur Confluence pour afficher ${what}.`
            : `Ajoutez votre site Confluence (Cloud ou auto-hébergé) pour afficher ${what}.`}
      </span>
      {connectorsAvailable && (
        <button className="btn small" onClick={() => openSettings('connectors')}>
          <Settings size={13} /> Réglages
        </button>
      )}
    </div>
  );
}
