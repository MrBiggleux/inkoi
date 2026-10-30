import type { ComponentType } from 'react';
import { useConfluence } from '@/lib/confluence';
import { GOOGLE_CALENDAR, useGoogleCalendar } from '@/lib/googleCalendar';
import { useJira } from '@/lib/jira';
import { useNotion } from '@/lib/notion';
import { ConfluenceSettings } from './ConfluenceSettings';
import { GoogleCalendarSettings } from './GoogleCalendarSettings';
import { JiraSettings } from './JiraSettings';
import { NotionSettings } from './NotionSettings';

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
  /** Remplace « Accès réseau : … » quand les hôtes sont ceux que l'utilisateur configure. */
  network?: string;
}

export const CONNECTOR_UI: Record<string, ConnectorUi> = {
  jira: {
    Settings: JiraSettings,
    load: () => useJira.getState().load(),
    network: 'Accès réseau : uniquement vos sites Jira',
  },
  [GOOGLE_CALENDAR]: {
    Settings: GoogleCalendarSettings,
    load: () => useGoogleCalendar.getState().load(),
    network: 'Accès réseau : uniquement Google (API Google Agenda, connexion, adresses iCal)',
  },
  confluence: {
    Settings: ConfluenceSettings,
    load: () => useConfluence.getState().load(),
    network: 'Accès réseau : uniquement vos sites Confluence',
  },
  notion: {
    Settings: NotionSettings,
    load: () => useNotion.getState().load(),
    network: 'Accès réseau : api.notion.com et les fichiers hébergés par Notion, en lecture seule',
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
    (s) => !s.loaded || s.config.connected || s.config.feeds.length > 0,
  );
  const confluence = useConfluence((s) => !s.loaded || s.sites.length > 0);
  const notion = useNotion((s) => !s.loaded || s.hasToken);
  return { jira, confluence, [GOOGLE_CALENDAR]: googleCalendar, notion };
}
