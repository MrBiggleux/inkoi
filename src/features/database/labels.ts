import { t, type MessageKey, type Translate } from '@/i18n';
import type { ReminderOffset } from './model';

/**
 * Libellés traduits à la lecture : chaque propriété de l'objet renvoie le texte dans la langue
 * courante (accesseur). Les tables exportées (`PROPERTY_LABELS`, `REMINDER_LABELS`…) gardent
 * leur forme `Record<…, string>` pour les autres écrans, et suivent un changement de langue
 * sans relancer l'application. Dans un composant, préférer `useT()` avec les clés (`*_KEYS`),
 * pour être redessiné au changement de langue.
 */
export function translatedLabels<K extends string>(keys: Record<K, MessageKey>): Record<K, string> {
  const labels = {} as Record<K, string>;
  for (const [name, key] of Object.entries(keys) as [K, MessageKey][])
    Object.defineProperty(labels, name, { get: () => t(key), enumerable: true });
  return labels;
}

/** Clés des délais de rappel. */
export const REMINDER_KEYS: Record<ReminderOffset, MessageKey> = {
  none: 'database.reminders.none',
  '0': 'database.reminders.atTime',
  '5': 'database.reminders.minutes5',
  '15': 'database.reminders.minutes15',
  '60': 'database.reminders.hour1',
  '1440': 'database.reminders.day1',
};

/** Choix du rappel pour un `Select`, dans la langue de `t`. */
export const reminderOptions = (tr: Translate) =>
  (Object.keys(REMINDER_KEYS) as ReminderOffset[]).map((value) => ({
    value,
    label: tr(REMINDER_KEYS[value]),
  }));
