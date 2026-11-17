import { create } from 'zustand';
import { notify as systemNotify } from '@/lib/notify';

/** Genre d'une notification : celui des toasts (`store/toasts.ts`). */
export type NotificationKind = 'info' | 'success' | 'error' | 'reminder';

export interface AppNotification {
  id: number;
  kind: NotificationKind;
  /** Titre (notification système), absent pour un simple message. */
  title?: string;
  message: string;
  /** Date de la dernière occurrence (ms). */
  at: number;
  /** Même notification répétée de près (voir `REPEAT_MS`) : regroupée, comptée. */
  count: number;
  read: boolean;
  action?: { label: string; run: () => void };
}

/** Historique gardé pendant la session (le plus récent en tête). */
const MAX = 100;
/** Délai sous lequel une notification identique est comptée au lieu d'être ajoutée. */
const REPEAT_MS = 10_000;

interface NotificationsState {
  items: AppNotification[];
  add: (item: Omit<AppNotification, 'id' | 'at' | 'count' | 'read'>) => void;
  markAllRead: () => void;
  remove: (id: number) => void;
  clear: () => void;
}

let nextId = 1;

/**
 * Centre de notifications (#73, repris de Gitsune) : tout ce qui s'est affiché en toast, et
 * les notifications système des suivis (Jira, Confluence), à relire à son rythme. Gardé en
 * mémoire pendant la session seulement : rien n'est écrit sur le disque.
 */
export const useNotifications = create<NotificationsState>((set, get) => ({
  items: [],
  add(item) {
    const now = Date.now();
    const [latest, ...rest] = get().items;
    if (
      latest &&
      latest.kind === item.kind &&
      latest.title === item.title &&
      latest.message === item.message &&
      now - latest.at < REPEAT_MS
    ) {
      set({ items: [{ ...latest, at: now, count: latest.count + 1, read: false }, ...rest] });
      return;
    }
    set({
      items: [{ ...item, id: nextId++, at: now, count: 1, read: false }, ...get().items].slice(
        0,
        MAX,
      ),
    });
  },
  markAllRead() {
    if (get().items.some((n) => !n.read))
      set({ items: get().items.map((n) => (n.read ? n : { ...n, read: true })) });
  },
  remove: (id) => set({ items: get().items.filter((n) => n.id !== id) }),
  clear: () => set({ items: [] }),
}));

/**
 * Notification système (centre de notifications de l'OS), gardée aussi dans l'historique.
 * Même signature que `lib/notify` : les suivis l'appellent à sa place.
 */
export function notify(title: string, body: string, kind: NotificationKind = 'info') {
  useNotifications.getState().add({ kind, title, message: body });
  return systemNotify(title, body);
}
