import { ShieldCheck } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Switch } from '@/components/ui';
import {
  connectorsAvailable,
  describePermission,
  listConnectors,
  setConnectorEnabled,
  type ConnectorInfo,
} from '@/lib/connectors';
import { useJira } from '@/lib/jira';
import { ConnectorMark } from './ConnectorMark';
import { JiraSettings } from './JiraSettings';

export function ConnectorsSettings() {
  const [connectors, setConnectors] = useState<ConnectorInfo[]>([]);

  const refresh = () => {
    void listConnectors().then(setConnectors);
    // L'éditeur (collage, commande « / ») suit l'activation de Jira.
    void useJira.getState().load();
  };
  useEffect(refresh, []);

  return (
    <div className="section">
      <h3>Connecteurs</h3>
      <p className="hint">
        Les connecteurs relient Notylus à d'autres applications. Chacun doit être activé
        explicitement, après lecture de ses permissions.
      </p>
      {!connectorsAvailable && (
        <p className="muted">
          Les connecteurs sont disponibles dans l'application de bureau et mobile.
        </p>
      )}
      <div className="connector-list">
        {connectors.map((c) => (
          <div key={c.id} className="card">
            <div className="connector-head">
              <ConnectorMark id={c.id} />
              <div className="connector-head-text">
                <strong>{c.name}</strong> <small className="faint">v{c.version}</small>
                <div className="muted">{c.description}</div>
              </div>
              <Switch
                on={c.enabled}
                label={`Activer ${c.name}`}
                onChange={async (on) => {
                  await setConnectorEnabled(c.id, on);
                  refresh();
                }}
              />
            </div>
            <ul className="permissions">
              {c.permissions.map((p, i) => (
                <li key={i}>
                  <ShieldCheck size={13} />{' '}
                  {c.id === 'jira' && p.kind === 'network'
                    ? 'Accès réseau : uniquement vos sites Jira'
                    : describePermission(p)}
                </li>
              ))}
            </ul>
            {c.id === 'jira' && c.enabled && <JiraSettings />}
          </div>
        ))}
      </div>
    </div>
  );
}
