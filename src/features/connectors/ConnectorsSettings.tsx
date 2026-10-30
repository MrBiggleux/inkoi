import { ChevronRight, ShieldCheck } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Switch } from '@/components/ui';
import {
  connectorsAvailable,
  describePermission,
  listConnectors,
  setConnectorEnabled,
  type ConnectorInfo,
} from '@/lib/connectors';
import { ConnectorMark } from './ConnectorMark';
import { CONNECTOR_UI, useConfiguredConnectors } from './registry';

/** Cartes dépliées ou repliées par l'utilisateur, gardées d'une ouverture à l'autre. */
const OPEN_KEY = 'notylus.connectors.open';

function readOpen(): Record<string, boolean> {
  try {
    return JSON.parse(localStorage.getItem(OPEN_KEY) ?? '{}') as Record<string, boolean>;
  } catch {
    return {};
  }
}

export function ConnectorsSettings() {
  const [connectors, setConnectors] = useState<ConnectorInfo[]>([]);
  const [open, setOpen] = useState(readOpen);
  const configured = useConfiguredConnectors();

  const refresh = () => {
    void listConnectors().then(setConnectors);
    // L'éditeur (collage, commande « / ») suit l'activation de chaque connecteur.
    for (const ui of Object.values(CONNECTOR_UI)) void ui.load?.();
  };
  useEffect(refresh, []);

  const toggle = (id: string, value: boolean) =>
    setOpen((current) => {
      const next = { ...current, [id]: value };
      try {
        localStorage.setItem(OPEN_KEY, JSON.stringify(next));
      } catch {
        // Stockage indisponible : l'état ne vaut que pour cette ouverture.
      }
      return next;
    });

  // Prêt : activé, et configuré s'il le demande. Les autres sont à installer ou à configurer.
  const ready = (c: ConnectorInfo) => c.enabled && configured[c.id] !== false;
  const groups = [
    { id: 'ready', title: 'Installés et configurés', items: connectors.filter(ready) },
    {
      id: 'pending',
      title: 'Non installés ou à configurer',
      items: connectors.filter((c) => !ready(c)),
    },
  ];

  const card = (c: ConnectorInfo) => {
    const ui = CONNECTOR_UI[c.id] ?? {};
    const needsSetup = c.enabled && configured[c.id] === false;
    // Un connecteur activé mais pas encore configuré s'ouvre déplié : il attend une action.
    const expanded = open[c.id] ?? needsSetup;
    const detailId = `connector-detail-${c.id}`;
    return (
      <div key={c.id} className={`card connector-card${expanded ? ' open' : ''}`}>
        <div className="connector-head">
          <button
            type="button"
            className="connector-toggle"
            aria-expanded={expanded}
            aria-controls={detailId}
            onClick={() => toggle(c.id, !expanded)}
          >
            <ChevronRight size={16} className="connector-chevron" aria-hidden />
            <ConnectorMark id={c.id} />
            <span className="connector-head-text">
              <span className="connector-title">
                <strong>{c.name}</strong> <small className="faint">v{c.version}</small>
                {needsSetup && <span className="connector-badge">À configurer</span>}
              </span>
              <span className="muted">{c.description}</span>
            </span>
          </button>
          <Switch
            on={c.enabled}
            label={`Activer ${c.name}`}
            onChange={async (on) => {
              await setConnectorEnabled(c.id, on);
              // Activé : on montre ses réglages ; désactivé, il rejoint les autres replié.
              toggle(c.id, on && !!ui.Settings);
              refresh();
            }}
          />
        </div>
        {/* Astuce React : `inert` (React 19) retire le contenu replié du clavier et des
            lecteurs d'écran, sans le démonter : les réglages en cours de saisie sont gardés. */}
        <div id={detailId} className="connector-detail" inert={!expanded}>
          <div className="connector-detail-inner">
            <ul className="permissions">
              {c.permissions.map((p, i) => (
                <li key={i}>
                  <ShieldCheck size={13} />{' '}
                  {p.kind === 'network' && ui.network ? ui.network : describePermission(p)}
                </li>
              ))}
            </ul>
            {c.enabled && ui.Settings && <ui.Settings />}
          </div>
        </div>
      </div>
    );
  };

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
      {connectors.length > 0 &&
        groups.map((g) => (
          <section key={g.id} className="connector-group" aria-labelledby={`connectors-${g.id}`}>
            <h4 id={`connectors-${g.id}`}>
              {g.title} <span className="connector-count">{g.items.length}</span>
            </h4>
            {g.items.length ? (
              <div className="connector-list">{g.items.map(card)}</div>
            ) : (
              <p className="muted connector-empty">
                {g.id === 'ready'
                  ? 'Aucun connecteur prêt : activez-en un ci-dessous.'
                  : 'Tous les connecteurs sont installés et configurés.'}
              </p>
            )}
          </section>
        ))}
    </div>
  );
}
