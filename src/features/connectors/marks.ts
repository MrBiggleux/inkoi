import { NotebookTabs, PenTool, Plug, type LucideIcon } from 'lucide-react';
import confluenceLogo from '@/assets/connectors/confluence.svg';
import githubLogo from '@/assets/connectors/github.svg';
import googleCalendarLogo from '@/assets/connectors/google-calendar.svg';
import jiraLogo from '@/assets/connectors/jira.svg';
import notionLogo from '@/assets/connectors/notion.svg';
import webhookLogo from '@/assets/connectors/webhook.svg';

/** Logos officiels (marques déposées, pour identifier le service) : `src/assets/connectors/`. */
const LOGOS: Record<string, string> = {
  jira: jiraLogo,
  confluence: confluenceLogo,
  github: githubLogo,
  'google-calendar': googleCalendarLogo,
  notion: notionLogo,
  webhook: webhookLogo,
};

/** Teintes du thème (`--hue-*`, styles/themes.css) pour les icônes colorées. */
export const HUES = [
  'blue',
  'purple',
  'green',
  'orange',
  'pink',
  'red',
  'yellow',
  'brown',
] as const;
export type Hue = (typeof HUES)[number];

/**
 * Connecteurs sans logo libre : une icône Lucide sur une pastille teintée (un connecteur absent
 * d'ici et de `LOGOS` reçoit une prise à une teinte stable).
 */
const ICONS: Record<string, { icon: LucideIcon; hue: Hue }> = {
  onenote: { icon: NotebookTabs, hue: 'purple' },
  craft: { icon: PenTool, hue: 'blue' },
};

/** Teinte stable d'un connecteur inconnu : la même à chaque affichage. */
export function hueOf(id: string): Hue {
  let hash = 0;
  for (const char of id) hash = (hash * 31 + char.charCodeAt(0)) | 0;
  return HUES[Math.abs(hash) % HUES.length];
}

export type Mark = { kind: 'logo'; src: string } | { kind: 'icon'; icon: LucideIcon; hue: Hue };

/** Logo officiel s'il existe, sinon icône connue, sinon une prise à la teinte stable. */
export function markOf(id: string): Mark {
  const src = LOGOS[id];
  if (src) return { kind: 'logo', src };
  const known = ICONS[id];
  return known ? { kind: 'icon', ...known } : { kind: 'icon', icon: Plug, hue: hueOf(id) };
}
