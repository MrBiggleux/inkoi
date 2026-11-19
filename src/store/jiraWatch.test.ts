import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { JiraIssue } from '@/lib/jira';

const settings = new Map<string, unknown>();
const notify = vi.fn();
const invokeConnector = vi.fn();

vi.mock('@/lib/backend', () => ({
  backend: {
    getSetting: (key: string) => Promise.resolve(settings.get(key) ?? null),
    setSetting: (key: string, value: unknown) => Promise.resolve(void settings.set(key, value)),
    // Rappels des pages : envoyés par le cœur (#98), absents de ces tests.
    configureReminders: () => Promise.resolve(),
    onReminder: () => () => undefined,
  },
  describeError: (e: unknown) => String(e),
}));
vi.mock('@/lib/notify', () => ({ notify: (...args: unknown[]) => notify(...args) }));
vi.mock('@/lib/connectors', () => ({
  connectorsAvailable: true,
  invokeConnector: (...args: unknown[]) => invokeConnector(...args),
  getConnectorConfig: vi.fn(),
  listConnectors: vi.fn(),
  setConnectorConfig: vi.fn(),
}));

const { useJira } = await import('@/lib/jira');
const { assignedAgendaItems, newAssignments, uniqueIssues, useJiraWatch } =
  await import('./jiraWatch');
const { startReminderLoop, useAgenda } = await import('./agenda');
const { reminderKey } = await import('@/features/database/agenda');

const issue = (key: string, siteId = 'acme', dueDate: string | null = null) =>
  ({
    key,
    siteId,
    siteName: 'Acme',
    summary: `Ticket ${key}`,
    url: `https://acme.atlassian.net/browse/${key}`,
    dueDate,
  }) as JiraIssue;

/** Réponses du connecteur : tickets assignés et mentions de l'interrogation en cours. */
let assigned: JiraIssue[] = [];
let mentioned: JiraIssue[] = [];

describe('suivi Jira', () => {
  beforeEach(async () => {
    assigned = [];
    mentioned = [];
    settings.clear();
    notify.mockReset();
    invokeConnector.mockReset();
    invokeConnector.mockImplementation((_id: string, action: string) =>
      Promise.resolve(action === 'query' ? { issues: assigned, truncated: false } : mentioned),
    );
    useJira.setState({
      enabled: true,
      loaded: true,
      sites: [
        {
          id: 'acme',
          name: 'Acme',
          baseUrl: '',
          deployment: 'cloud',
          auth: { type: 'basic', username: 'a', token: '' },
        },
        { id: 'public', name: 'Public', baseUrl: '', deployment: 'server', auth: { type: 'none' } },
      ],
    });
    await useJiraWatch.getState().load();
  });

  it('premier passage : aucune notification pour les tickets déjà assignés', () => {
    expect(newAssignments(undefined, [issue('PAY-1')])).toEqual([]);
    expect(newAssignments(['PAY-1'], [issue('PAY-1'), issue('PAY-2')]).map((i) => i.key)).toEqual([
      'PAY-2',
    ]);
  });

  it('une requête par site avec compte, puis une notification par nouvelle assignation', async () => {
    assigned = [issue('PAY-1')];
    await useJiraWatch.getState().check();
    expect(notify).not.toHaveBeenCalled();
    // Le site public (anonyme) n'est jamais interrogé.
    expect(invokeConnector.mock.calls.every(([, , input]) => input.siteId === 'acme')).toBe(true);
    expect(invokeConnector.mock.calls.filter(([, action]) => action === 'query')).toHaveLength(1);

    assigned = [issue('PAY-1'), issue('PAY-2')];
    await useJiraWatch.getState().check();
    expect(notify).toHaveBeenCalledTimes(1);
    expect(notify.mock.calls[0][0]).toContain('PAY-2');

    // Relancement de l'application : l'état connu est relu, rien ne sonne à nouveau.
    await useJiraWatch.getState().load();
    await useJiraWatch.getState().check();
    expect(notify).toHaveBeenCalledTimes(1);
  });

  it('mentions sans doublon, masquées jusqu’à ce qu’elles quittent « En cours »', async () => {
    expect(uniqueIssues([issue('PAY-1'), issue('PAY-1'), issue('PAY-1', 'autre')])).toHaveLength(2);
    mentioned = [issue('PAY-7'), issue('PAY-7'), issue('PAY-8')];
    await useJiraWatch.getState().check();
    expect(useJiraWatch.getState().mentions.map((i) => i.key)).toEqual(['PAY-7', 'PAY-8']);

    await useJiraWatch.getState().hide(issue('PAY-7'));
    await useJiraWatch.getState().check();
    expect(useJiraWatch.getState().hidden).toEqual(['acme:PAY-7']);

    // PAY-7 n'est plus en cours : sa tâche disparaît, et son masquage est oublié.
    mentioned = [issue('PAY-8')];
    await useJiraWatch.getState().check();
    expect(useJiraWatch.getState().mentions.map((i) => i.key)).toEqual(['PAY-8']);
    expect(useJiraWatch.getState().hidden).toEqual([]);
  });

  it('mentions désactivées : aucune requête de mentions', async () => {
    await useJiraWatch.getState().saveSettings({ mentions: false });
    await useJiraWatch.getState().check();
    expect(invokeConnector.mock.calls.some(([, action]) => action === 'mentions')).toBe(false);
  });

  it('tickets assignés avec une échéance : tâches datées et rappel, sans requête de plus', async () => {
    assigned = [issue('PAY-1', 'acme', '2026-11-03'), issue('PAY-2')];
    await useJiraWatch.getState().check();
    const items = useAgenda.getState().jira;
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({
      rowId: 'PAY-1',
      date: '2026-11-03',
      reminder: '0',
      done: false,
      jira: { key: 'PAY-1', siteId: 'acme', url: 'https://acme.atlassian.net/browse/PAY-1' },
    });
    // Sans échéance : dans sa propre section, pas dans l'agenda daté.
    expect(useJiraWatch.getState().assigned.map((i) => i.key)).toEqual(['PAY-1', 'PAY-2']);
    // Une seule requête de tickets assignés (celle de #170) : rien de plus pour les tâches.
    expect(invokeConnector.mock.calls.filter(([, action]) => action === 'query')).toHaveLength(1);
  });

  it('échéance déplacée : date mise à jour et rappel réarmé ; ticket terminé : tâche retirée', async () => {
    assigned = [issue('PAY-1', 'acme', '2026-11-03')];
    await useJiraWatch.getState().check();
    const before = reminderKey(useAgenda.getState().jira[0]);
    assigned = [issue('PAY-1', 'acme', '2026-11-10')];
    await useJiraWatch.getState().check();
    const after = useAgenda.getState().jira[0];
    expect(after.date).toBe('2026-11-10');
    expect(reminderKey(after)).not.toBe(before);
    assigned = [];
    await useJiraWatch.getState().check();
    expect(useAgenda.getState().jira).toEqual([]);
  });

  it('masquée, réglée ou désactivée : la tâche suit les réglages', async () => {
    assigned = [issue('PAY-1', 'acme', '2026-11-03')];
    await useJiraWatch.getState().check();
    await useJiraWatch.getState().saveSettings({ assignedReminder: '1440' });
    expect(useAgenda.getState().jira[0].reminder).toBe('1440');
    await useJiraWatch.getState().hide({ siteId: 'acme', key: 'PAY-1' });
    expect(useAgenda.getState().jira).toEqual([]);
    expect(assignedAgendaItems(assigned, [], 'none')[0].reminder).toBe('none');
    await useJiraWatch.getState().saveSettings({ assignedTasks: false });
    expect(useAgenda.getState().jira).toEqual([]);
  });

  it("un ticket assigné et mentionné n'apparaît qu'une fois, parmi les assignés", async () => {
    assigned = [issue('PAY-1')];
    mentioned = [issue('PAY-1'), issue('PAY-9')];
    await useJiraWatch.getState().check();
    expect(useJiraWatch.getState().mentions.map((i) => i.key)).toEqual(['PAY-9']);
  });

  it('dernier état gardé : tâches affichées au lancement, avant toute interrogation', async () => {
    assigned = [issue('PAY-1', 'acme', '2026-11-03')];
    await useJiraWatch.getState().check();
    useAgenda.setState({ jira: [] });
    useJiraWatch.setState({ assigned: [] });
    await useJiraWatch.getState().load();
    expect(useAgenda.getState().jira.map((i) => i.rowId)).toEqual(['PAY-1']);
    expect(useJiraWatch.getState().assigned[0]).not.toHaveProperty('assignee.name');
  });

  it("le rappel d'une échéance sonne une fois et ouvre le ticket", async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date(2026, 10, 3, 9, 5));
    try {
      assigned = [issue('PAY-1', 'acme', '2026-11-03')];
      await useJiraWatch.getState().check();
      notify.mockReset();
      const stop = startReminderLoop();
      await vi.waitFor(() => expect(notify).toHaveBeenCalledTimes(1));
      expect(notify.mock.calls[0][0]).toBe('Échéance Jira : PAY-1 · Ticket PAY-1');
      expect(notify.mock.calls[0][1]).toContain("aujourd'hui");
      stop();
      // Relancement : le rappel déjà envoyé ne sonne pas une seconde fois.
      const again = startReminderLoop();
      await new Promise((r) => setTimeout(r, 20));
      expect(notify).toHaveBeenCalledTimes(1);
      again();
    } finally {
      vi.useRealTimers();
    }
  });
});
