import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { GoogleEvent } from '@/lib/googleCalendar';

const settings = new Map<string, unknown>();
const notify = vi.fn();

vi.mock('@/lib/backend', () => ({
  backend: {
    getSetting: (key: string) => Promise.resolve(settings.get(key) ?? null),
    setSetting: (key: string, value: unknown) => Promise.resolve(void settings.set(key, value)),
    listPages: () => Promise.resolve([]),
    // Rappels des pages : envoyés par le cœur (#98), absents de ces tests.
    configureReminders: () => Promise.resolve(),
    onReminder: () => () => undefined,
  },
  describeError: (e: unknown) => String(e),
}));
vi.mock('@/lib/notify', () => ({ notify: (...args: unknown[]) => notify(...args) }));

const { startReminderLoop } = await import('./agenda');
const { useGoogleCalendarWatch, DEFAULT_GOOGLE_WATCH } = await import('./googleCalendarWatch');

/** Évènement qui commence dans 5 minutes, avec un rappel 10 minutes avant (donc échu). */
const soon = (): GoogleEvent => {
  const start = new Date(Date.now() + 5 * 60_000);
  return {
    id: 'google:moi@gmail.com:appel',
    source: 'google',
    accountId: 'account-1',
    accountEmail: 'moi@gmail.com',
    calendarId: 'moi@gmail.com',
    calendarName: 'Moi',
    color: null,
    title: 'Appel',
    location: null,
    url: null,
    start: start.toISOString(),
    end: new Date(start.getTime() + 30 * 60_000).toISOString(),
    allDay: false,
    reminders: [10],
    tentative: false,
  };
};

const flush = () => vi.advanceTimersByTimeAsync(0);

describe('rappels des évènements Google Agenda', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    settings.clear();
    notify.mockReset();
    useGoogleCalendarWatch.setState({ settings: DEFAULT_GOOGLE_WATCH, upcoming: [soon()] });
  });
  afterEach(() => vi.useRealTimers());

  it('sonne une fois, même après plusieurs synchronisations et un redémarrage', async () => {
    const stop = startReminderLoop();
    await flush();
    expect(notify).toHaveBeenCalledTimes(1);
    expect(notify).toHaveBeenCalledWith('Rappel : Appel', 'Moi · dans 5 minutes');

    // Synchronisation : le même évènement revient (nouvel objet).
    useGoogleCalendarWatch.setState({ upcoming: [soon()] });
    await vi.advanceTimersByTimeAsync(30_000);
    expect(notify).toHaveBeenCalledTimes(1);
    stop();

    // Lancement suivant : les rappels déjà envoyés sont relus.
    const again = startReminderLoop();
    await flush();
    expect(notify).toHaveBeenCalledTimes(1);
    again();
  });

  it('réglage coupé : aucun rappel', async () => {
    useGoogleCalendarWatch.setState({
      settings: { ...DEFAULT_GOOGLE_WATCH, reminders: false },
    });
    const stop = startReminderLoop();
    await flush();
    expect(notify).not.toHaveBeenCalled();
    stop();
  });
});
