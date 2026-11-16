import type { ConnectorInfo, Permission } from '@bestiaire/connectors';
import { t } from '@/i18n';
import { backend } from './backend';
import { isDemo, isTauri } from './platform';

// Contrat du registre : types du kit du Bestiaire (`@bestiaire/connectors`, miroir du crate
// `bestiaire-connectors`).
export type { ConnectorInfo, Permission };

/** Les connecteurs s'exécutent côté Rust (simulés en démo) : indisponibles dans la version web. */
export const connectorsAvailable = isTauri || isDemo;

export const listConnectors = (): Promise<ConnectorInfo[]> => backend.listConnectors();

export const setConnectorEnabled = (id: string, enabled: boolean): Promise<void> =>
  backend.setConnectorEnabled(id, enabled);

export const invokeConnector = <T = unknown>(
  id: string,
  action: string,
  input: unknown,
): Promise<T> => backend.invokeConnector(id, action, input);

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
