import type { ConnectorInfo, Permission } from '@bestiaire/connectors';
import { t } from '@/i18n';
import { backend } from './backend';
import { isEngineError } from './backend/errors';
import { isDemo, isTauri } from './platform';

// Contrat du registre : types du kit du Bestiaire (`@bestiaire/connectors`, miroir du crate
// `bestiaire-connectors`).
export type { ConnectorInfo, Permission };

/** Les connecteurs s'exécutent côté Rust (simulés en démo) : indisponibles dans la version web. */
export const connectorsAvailable = isTauri || isDemo;

export const listConnectors = (): Promise<ConnectorInfo[]> => backend.listConnectors();

export const setConnectorEnabled = (id: string, enabled: boolean): Promise<void> =>
  backend.setConnectorEnabled(id, enabled);

/**
 * Lectures des connecteurs (tickets, pages, recherches) : relancées après une erreur passagère.
 * Les écritures (suivre une page, créer, modifier) ne le sont jamais : elles pourraient se faire
 * deux fois.
 */
const READ_ACTIONS = new Set([
  'get_issues',
  'get_pages',
  'resolve',
  'search',
  'query',
  'mentions',
  'filters',
  'boards',
  'board',
  'changes',
  'favourites',
  'watched',
]);
/** Erreurs qui passent d'elles-mêmes : réseau pas encore prêt (réveil, démarrage), délai, débit. */
const TRANSIENT = new Set(['network', 'timeout', 'connectorRateLimited', 'databaseUnavailable']);
/** Attentes avant chaque nouvel essai. */
export const RETRY_DELAYS = [800, 2500];

export const isTransient = (error: unknown) => isEngineError(error) && TRANSIENT.has(error.code);

export async function invokeConnector<T = unknown>(
  id: string,
  action: string,
  input: unknown,
): Promise<T> {
  const retries = READ_ACTIONS.has(action) ? RETRY_DELAYS : [];
  for (let attempt = 0; ; attempt++) {
    try {
      return await backend.invokeConnector<T>(id, action, input);
    } catch (error) {
      if (attempt >= retries.length || !isTransient(error)) throw error;
      await new Promise((resolve) => setTimeout(resolve, retries[attempt]));
    }
  }
}

/** Réglages d'un connecteur, secrets masqués (`null` s'il n'en a pas). */
export const getConnectorConfig = <T>(id: string): Promise<T | null> =>
  backend.getConnectorConfig(id);

/** Enregistre des réglages ; renvoie leur version masquée. */
export const setConnectorConfig = <T>(id: string, config: T): Promise<T | null> =>
  backend.setConnectorConfig(id, config);

export function describePermission(permission: Permission): string {
  switch (permission.kind) {
    case 'network':
      return permission.hosts.includes('*')
        ? t('connectors.permissions.networkAny')
        : t('connectors.permissions.networkHosts', { hosts: permission.hosts.join(', ') });
    case 'readPages':
      return t('connectors.permissions.readPages');
    case 'writePages':
      return t('connectors.permissions.writePages');
  }
}
