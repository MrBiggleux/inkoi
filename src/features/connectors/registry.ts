import type { ComponentType } from 'react';
import { t } from '@/i18n';
import { useConfluence } from '@/lib/confluence';
import { CRAFT, useCraft } from '@/lib/craft';
import { GITHUB, useGitHub } from '@/lib/github';
import { GOOGLE_CALENDAR, useGoogleCalendar } from '@/lib/googleCalendar';
import { useJira } from '@/lib/jira';
import { MCP, useMcp } from '@/lib/mcp';
import { useNotion } from '@/lib/notion';
import { ONENOTE, useOneNote } from '@/lib/onenote';
import { ConfluenceSettings } from './ConfluenceSettings';
import { CraftSettings } from './CraftSettings';
import { GitHubSettings } from './GitHubSettings';
import { GoogleCalendarSettings } from './GoogleCalendarSettings';
import { JiraSettings } from './JiraSettings';
import { McpSettings } from './McpSettings';
import { NotionSettings } from './NotionSettings';
import { OneNoteSettings } from './OneNoteSettings';

/**
 * Ce que les réglages savent de chaque connecteur, au-delà de sa description par le cœur : son
 * panneau de réglages (affiché une fois activé), le rechargement de son état partagé et le texte
 * de sa permission réseau quand les hôtes viennent de ses réglages. Un nouveau connecteur ajoute
 * ici une entrée, et une ligne à `useConfiguredConnectors` s'il demande une configuration.
 */
export interface ConnectorUi {
  Settings?: ComponentType;
  /**
   * Relit l'état partagé du connecteur (activation, réglages) : appelé à l'ouverture des réglages
   * et après chaque activation, pour que l'éditeur (collage, commande « / ») le suive aussitôt.
   */
  load?: () => Promise<void>;
  /**
   * Remplace « Accès réseau : … » quand les hôtes sont ceux que l'utilisateur configure ; un
   * accesseur le lit dans la langue courante à chaque affichage.
   */
  network?: string;
}

export const CONNECTOR_UI: Record<string, ConnectorUi> = {
  jira: {
    Settings: JiraSettings,
    load: () => useJira.getState().load(),
    get network() {
      return t('connectors.network.jira');
    },
  },
  [GOOGLE_CALENDAR]: {
    Settings: GoogleCalendarSettings,
    load: () => useGoogleCalendar.getState().load(),
    get network() {
      return t('connectors.network.googleCalendar');
    },
  },
  confluence: {
    Settings: ConfluenceSettings,
    load: () => useConfluence.getState().load(),
    get network() {
      return t('connectors.network.confluence');
    },
  },
  [GITHUB]: {
    Settings: GitHubSettings,
    load: () => useGitHub.getState().load(),
    get network() {
      return t('connectors.network.github');
    },
  },
  notion: {
    Settings: NotionSettings,
    load: () => useNotion.getState().load(),
    get network() {
      return t('connectors.network.notion');
    },
  },
  [CRAFT]: {
    Settings: CraftSettings,
    load: () => useCraft.getState().load(),
    get network() {
      return t('connectors.network.craft');
    },
  },
  [MCP]: {
    Settings: McpSettings,
    load: () => useMcp.getState().load(),
    get network() {
      return t('connectors.network.mcp');
    },
  },
  [ONENOTE]: {
    Settings: OneNoteSettings,
    load: () => useOneNote.getState().load(),
    get network() {
      return t('connectors.network.onenote');
    },
  },
};

/**
 * Connecteurs qui demandent une configuration, et s'ils l'ont. Un connecteur absent d'ici n'en
 * demande pas : activé, il est prêt.
 *
 * Astuce React : les hooks s'appellent toujours dans le même ordre, jamais dans une boucle ni
 * une condition. D'où une ligne par connecteur plutôt qu'un `map` sur le registre ; chaque
 * sélecteur Zustand reste étroit (un booléen), la liste ne se redessine que s'il change.
 */
export function useConfiguredConnectors(): Record<string, boolean> {
  // Tant que les réglages ne sont pas lus, rien n'est déclaré « à configurer ».
  const jira = useJira((s) => !s.loaded || s.sites.length > 0);
  const googleCalendar = useGoogleCalendar(
    (s) => !s.loaded || s.config.accounts.length > 0 || s.config.feeds.length > 0,
  );
  const confluence = useConfluence((s) => !s.loaded || s.sites.length > 0);
  const notion = useNotion((s) => !s.loaded || s.hasToken);
  const craft = useCraft((s) => !s.loaded || s.hasLink);
  const onenote = useOneNote((s) => !s.loaded || s.config.connected);
  const github = useGitHub((s) => !s.loaded || s.accounts.length > 0);
  return {
    jira,
    confluence,
    [GOOGLE_CALENDAR]: googleCalendar,
    [GITHUB]: github,
    notion,
    [CRAFT]: craft,
    [ONENOTE]: onenote,
  };
}
