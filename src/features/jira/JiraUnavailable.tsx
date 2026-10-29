import { Settings } from 'lucide-react';
import { connectorsAvailable } from '@/lib/connectors';
import { useJira } from '@/lib/jira';
import { useUiStore } from '@/store/ui';
import { TypeIcon } from './JiraCard';

/** Explique comment rendre Jira disponible (application, activation, site). */
export function JiraUnavailable({ what, compact = false }: { what: string; compact?: boolean }) {
  const openSettings = useUiStore((s) => s.openSettings);
  const enabled = useJira((s) => s.enabled);
  return (
    <div className={`jira-notice${compact ? ' compact' : ''}`} contentEditable={false}>
      <TypeIcon name="task" />
      <span>
        {!connectorsAvailable
          ? compact
            ? 'Dernière version enregistrée : Jira se met à jour dans l’application de bureau et mobile.'
            : "Les tickets Jira s'affichent dans l'application de bureau et mobile."
          : !enabled
            ? `Activez le connecteur Jira pour afficher ${what}.`
            : `Ajoutez votre site Jira (Cloud ou auto-hébergé) pour afficher ${what}.`}
      </span>
      {connectorsAvailable && (
        <button className="btn small" onClick={() => openSettings('connectors')}>
          <Settings size={13} /> Réglages
        </button>
      )}
    </div>
  );
}
