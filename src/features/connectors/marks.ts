import { CalendarDays, NotebookText, Plug, Webhook, type LucideIcon } from 'lucide-react';
import confluenceLogo from '@/assets/connectors/confluence.svg';
import jiraLogo from '@/assets/connectors/jira.svg';

/** Logos officiels (marques déposées, pour identifier le service) : `src/assets/connectors/`. */
const LOGOS: Record<string, string> = {
  jira: jiraLogo,
  confluence: confluenceLogo,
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
 * Connecteurs sans logo libre : une icône Lucide sur une pastille teintée. Google Agenda en
 * fait partie : son logo est une marque dont Google réserve l'usage (pas de licence libre).
 */
const ICONS: Record<string, { icon: LucideIcon; hue: Hue }> = {
  webhook: { icon: Webhook, hue: 'purple' },
  'google-calendar': { icon: CalendarDays, hue: 'blue' },
  // Pas de logo sous licence libre vérifiée : une icône teintée.
  notion: { icon: NotebookText, hue: 'brown' },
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
