import {
  AtSign,
  Bell,
  CalendarDays,
  FileText,
  ListTodo,
  Sun,
  Check,
  ChevronDown,
  ChevronRight,
  ChevronsUp,
  ChevronUp,
  ExternalLink,
  EyeOff,
  Flag,
  Repeat,
  UserRound,
} from 'lucide-react';
import { useEffect, useMemo, useState, type CSSProperties } from 'react';
import { PageIcon } from '@/components/PageIcon';
import { agendaItemKey, BUCKET_LABELS } from '@/features/database/agenda';
import {
  groupList,
  isTaskList,
  listCounts,
  TASK_LISTS,
  type TaskGroup,
  type TaskListId,
} from '@/features/tasks/lists';
import { formatDate } from '@/features/database/values';
import {
  eventTimeLabel,
  GOOGLE_BUCKET_LABELS,
  upcomingGroups,
} from '@/features/googleCalendar/agenda';
import '@/features/googleCalendar/googleCalendar.css';
import { useT } from '@/i18n';
import { StatusPill, TypeIcon } from '@/features/jira/JiraCard';
import { useGoogleCalendar } from '@/lib/googleCalendar';
import { openExternal } from '@/lib/links';
import type { JiraIssue } from '@/lib/jira';
import { useGoogleCalendarWatch } from '@/store/googleCalendarWatch';
import { issueId, useJiraWatch } from '@/store/jiraWatch';
import { RowIcon } from '@/features/database/RowIcon';
import { openAgendaItem, toggleOrReport, useAgenda } from '@/store/agenda';
import { useRowLabel } from '@/store/rowLabels';
import { useUiStore } from '@/store/ui';
import { useWorkspace } from '@/store/workspace';
import { useInScope, useSpaces } from '@/store/spaces';
import type { PageSummary } from '@/lib/types';
import { SpaceFilter, SpaceTag } from '@/features/spaces/SpaceFilter';
import { EmptyState } from '@/components/Illustration';
import { opener } from './pageOpener';

const LIST_KEY = 'inkoi.tasks.list';

/** Liste choisie, retenue sur cet appareil (simple confort : rien d'autre n'en dépend). */
function readList(): TaskListId {
  try {
    const value = localStorage.getItem(LIST_KEY);
    return isTaskList(value) ? value : 'all';
  } catch {
    return 'all';
  }
}

const LIST_ICONS: Record<TaskListId, typeof Check> = {
  all: ListTodo,
  today: Sun,
  upcoming: CalendarDays,
  flagged: Flag,
  priority: ChevronsUp,
  repeating: Repeat,
  byPage: FileText,
};

/** Bouton « masquer » d'une tâche Jira (elle revient si le ticket quitte puis rejoint la liste). */
function HideJiraTask({ id, label }: { id: Pick<JiraIssue, 'siteId' | 'key'>; label: string }) {
  const t = useT();
  const hide = useJiraWatch((s) => s.hide);
  return (
    <button
      className="icon-btn small"
      title={t('shell.agendaPanel.hideTask')}
      aria-label={t('shell.agendaPanel.hide', { label })}
      onClick={() => void hide(id)}
    >
      <EyeOff size={13} />
    </button>
  );
}

/** Section de tickets Jira sans date : mentions, ou tickets assignés sans échéance. */
function JiraIssueSection({
  title,
  icon,
  issues,
}: {
  title: string;
  icon: React.ReactNode;
  issues: JiraIssue[];
}) {
  const t = useT();
  if (!issues.length) return null;
  return (
    <section className="agenda-group bucket-jira" aria-label={title}>
      <h3>
        {icon} {title} <span className="faint">{issues.length}</span>
      </h3>
      {issues.map((issue) => (
        <div key={issueId(issue)} className="agenda-item">
          <TypeIcon name={issue.issueType?.name} size={12} />
          <button
            className="agenda-main"
            title={t('shell.agendaPanel.openInJira', { key: issue.key })}
            onClick={() => void openExternal(issue.url)}
          >
            <span className="agenda-title">{issue.summary || issue.key}</span>
            <span className="agenda-meta">
              <span className="agenda-date">{issue.key}</span>
              <StatusPill status={issue.status} />
              <span className="agenda-source">{issue.siteName}</span>
            </span>
          </button>
          <HideJiraTask id={issue} label={issue.key} />
        </div>
      ))}
    </section>
  );
}

/** Panneau « Tâches et rappels » : échéances des bases et documents, puis tickets Jira. */
export function AgendaPanel() {
  const t = useT();
  const { items: pageItems, jira: jiraItems, loadAll } = useAgenda();
  const pages = useWorkspace((s) => s.pages);
  // Filtre « espace » (E1.4) : les tâches des pages de l'espace affiché, ou de tous. Les
  // tickets Jira n'ont pas d'espace : toujours montrés.
  const inScope = useInScope();
  const scope = useSpaces((s) => s.scope);
  const items = useMemo(() => {
    const spaceOf = new Map(pages.map((p) => [p.id, p.spaceId]));
    const kept = pageItems.filter((i) => {
      const space = spaceOf.get(i.pageId);
      return space === undefined || inScope(space);
    });
    return [...kept, ...jiraItems];
  }, [pageItems, jiraItems, pages, inScope]);
  const { setTemplatesOpen, closeSidebarOnMobile } = useUiStore.getState();
  const [showDone, setShowDone] = useState(false);
  const mentions = useJiraWatch((s) => s.mentions);
  const assigned = useJiraWatch((s) => s.assigned);
  const hidden = useJiraWatch((s) => s.hidden);
  const mentionsOn = useJiraWatch((s) => s.settings.enabled && s.settings.mentions);
  const assignedOn = useJiraWatch((s) => s.settings.enabled && s.settings.assignedTasks);
  const jiraTasks = useMemo(
    () => (mentionsOn ? mentions.filter((m) => !hidden.includes(issueId(m))) : []),
    [mentions, hidden, mentionsOn],
  );
  // Les tickets assignés avec une échéance sont dans les groupes datés ; les autres ici.
  const undated = useMemo(
    () => (assignedOn ? assigned.filter((i) => !i.dueDate && !hidden.includes(issueId(i))) : []),
    [assigned, hidden, assignedOn],
  );

  // Google Agenda : évènements du cache (lisibles hors ligne), du jour et des 7 prochains jours.
  const googleEvents = useGoogleCalendarWatch((s) => s.upcoming);
  const googleOn = useGoogleCalendarWatch((s) => s.settings.agenda);
  // Plusieurs comptes Google : l'infobulle de l'agenda dit de quel compte il vient.
  const severalGoogleAccounts = useGoogleCalendar((s) => s.config.accounts.length > 1);
  const googleGroups = useMemo(
    () => (googleOn ? upcomingGroups(googleEvents, new Date()) : []),
    [googleEvents, googleOn],
  );
  const googleCount = googleGroups.reduce((n, g) => n + g.events.length, 0);

  useEffect(() => void loadAll(), [loadAll]);

  // Listes (Aujourd'hui, À venir, Avec indicateur…) : `features/tasks/lists.ts`.
  const [list, setList] = useState<TaskListId>(readList);
  const chooseList = (next: TaskListId) => {
    setList(next);
    try {
      localStorage.setItem(LIST_KEY, next);
    } catch {
      // Stockage indisponible : la liste ne sera simplement pas retenue.
    }
  };
  const counts = useMemo(() => listCounts(items, new Date()), [items]);
  const groups = useMemo(
    () => groupList(items, list, new Date(), showDone),
    [items, list, showDone],
  );
  // Évènements Google et tickets Jira sans date : seulement dans « Toutes ».
  const extras = list === 'all';
  const groupTitle = (group: TaskGroup) => {
    if (group.kind === 'bucket') return BUCKET_LABELS[group.bucket];
    if (group.kind === 'priority') return t(`shell.agendaPanel.priorityGroups.${group.priority}`);
    if (group.pageId.startsWith('jira:')) return t('shell.agendaPanel.jira');
    const page = pages.find((p) => p.id === group.pageId);
    return (
      <>
        {page && <PageIcon kind={page.kind} icon={page.icon} size={12} />}{' '}
        {page?.title || t('common.untitled')}
      </>
    );
  };

  // Un échec (ligne supprimée, base d'une version plus récente) est dit, et la liste relue.
  const toggleDone = toggleOrReport;

  return (
    <div className="side-panel">
      <header className="side-head">
        <h2 className="sr-only">{t('shell.agendaPanel.title')}</h2>
        <SpaceFilter className="agenda-space" />
        <span className="spacer" />
        <button className={`chip${showDone ? ' on' : ''}`} onClick={() => setShowDone((v) => !v)}>
          <Check size={12} /> {t('shell.agendaPanel.showDone')}
        </button>
      </header>
      <div className="agenda-lists" role="group" aria-label={t('shell.agendaPanel.lists')}>
        {TASK_LISTS.map((id) => {
          const Icon = LIST_ICONS[id];
          return (
            <button
              key={id}
              type="button"
              className={`chip${list === id ? ' on' : ''}`}
              aria-pressed={list === id}
              onClick={(event) => {
                chooseList(id);
                // Puce à moitié cachée par le défilement : la ramène dans la vue.
                event.currentTarget.scrollIntoView({ block: 'nearest', inline: 'nearest' });
              }}
            >
              <Icon size={12} aria-hidden /> {t(`shell.agendaPanel.listNames.${id}`)}
              {id !== 'byPage' && counts[id] > 0 && <span className="faint">{counts[id]}</span>}
            </button>
          );
        })}
      </div>
      <div className="agenda-scroll">
        {groups.length === 0 && !extras && (
          <p className="agenda-list-empty">{t(`shell.agendaPanel.listEmpty.${list}`)}</p>
        )}
        {extras &&
          groups.length === 0 &&
          jiraTasks.length === 0 &&
          undated.length === 0 &&
          googleCount === 0 && (
            <EmptyState
              kind="tasks"
              compact
              title={t('shell.agendaPanel.empty')}
              hint={t('shell.agendaPanel.emptyHint')}
            >
              <button className="btn small primary" onClick={() => setTemplatesOpen(true)}>
                {t('shell.agendaPanel.createTaskList')}
              </button>
            </EmptyState>
          )}
        {groups.map((group) => (
          <section
            key={group.key}
            className={`agenda-group ${group.kind === 'bucket' ? `bucket-${group.bucket}` : `group-${group.kind}`}`}
            data-priority={group.kind === 'priority' ? group.priority : undefined}
          >
            <h3>
              {groupTitle(group)} <span className="faint">{group.items.length}</span>
            </h3>
            {group.items.map((item) => {
              // Ticket Jira assigné : lecture seule, un clic l'ouvre dans Jira.
              if (item.jira) {
                const { jira } = item;
                return (
                  <div key={`${item.pageId}:${item.rowId}`} className="agenda-item jira-task">
                    <button
                      className="check jira-open"
                      title={t('shell.agendaPanel.openInJira', { key: jira.key })}
                      aria-label={t('shell.agendaPanel.openInJira', { key: jira.key })}
                      onClick={() => void openExternal(jira.url)}
                    >
                      <ExternalLink size={10} />
                    </button>
                    <button className="agenda-main" onClick={() => void openExternal(jira.url)}>
                      <span className="agenda-title">{item.title}</span>
                      <span className="agenda-meta">
                        <span className="agenda-date">{formatDate(item.date)}</span>
                        {item.reminder !== 'none' && <Bell size={11} />}
                        <span className="agenda-source">
                          {t('shell.agendaPanel.jiraSource', { site: jira.siteName })}
                        </span>
                      </span>
                    </button>
                    <HideJiraTask id={jira} label={jira.key} />
                  </div>
                );
              }
              const page = pages.find((p) => p.id === item.pageId);
              return (
                <div key={agendaItemKey(item)} className={`agenda-item${item.done ? ' done' : ''}`}>
                  <button
                    className="check"
                    aria-label={
                      item.done ? t('shell.agendaPanel.markTodo') : t('shell.agendaPanel.markDone')
                    }
                    onClick={() => void toggleDone(item)}
                  >
                    {item.done && <Check size={12} className="check-pop" />}
                  </button>
                  <button
                    className="agenda-main"
                    // La ligne d'une date de cellule, la fiche d'une ligne sur la case de son
                    // contenu (ADR 0021 §5), ou le document qui porte la date ou la puce (#116) ;
                    // Ctrl / ⌘ + clic ou clic du milieu : dans un nouvel onglet (#518).
                    {...opener((newTab) => {
                      openAgendaItem(item, newTab);
                      closeSidebarOnMobile();
                    })}
                  >
                    <span className="agenda-title">{item.title}</span>
                    <span className="agenda-meta">
                      <span className="agenda-date">{formatDate(item.date)}</span>
                      {item.reminder !== 'none' && !item.done && <Bell size={11} />}
                      {/* Détails d'une case à cocher : répétition, priorité, indicateur. */}
                      {item.repeat && (
                        <Repeat
                          size={11}
                          aria-label={t(`editor.taskDetails.repeats.${item.repeat}`)}
                        />
                      )}
                      {item.priority && (
                        <span className="agenda-priority" data-priority={item.priority}>
                          {item.priority === 'high' ? (
                            <ChevronsUp size={11} aria-hidden />
                          ) : item.priority === 'medium' ? (
                            <ChevronUp size={11} aria-hidden />
                          ) : (
                            <ChevronDown size={11} aria-hidden />
                          )}
                          {t(`editor.taskDetails.priorities.${item.priority}`)}
                        </span>
                      )}
                      {item.flagged && (
                        <Flag
                          size={11}
                          className="agenda-flag"
                          aria-label={t('editor.taskDetails.flagged')}
                        />
                      )}
                      {page && (list !== 'byPage' || item.sourceRow) && (
                        <TaskSource
                          page={page}
                          sourceRow={item.sourceRow}
                          withPage={list !== 'byPage'}
                        />
                      )}
                      {/* Tous les espaces : celui de chaque tâche en étiquette (E1.4). */}
                      {page && scope === 'all' && <SpaceTag spaceId={page.spaceId} />}
                    </span>
                  </button>
                </div>
              );
            })}
          </section>
        ))}
        {extras && googleCount > 0 && (
          <section
            className="agenda-group bucket-google"
            aria-label={t('shell.agendaPanel.googleEvents')}
          >
            <h3>
              <CalendarDays size={12} /> {t('shell.agendaPanel.google')}{' '}
              <span className="faint">{googleCount}</span>
            </h3>
            {googleGroups.map(({ bucket, events }) => (
              <div key={bucket} role="group" aria-label={GOOGLE_BUCKET_LABELS[bucket]}>
                <h4 className="agenda-subhead">{GOOGLE_BUCKET_LABELS[bucket]}</h4>
                {events.map((event) => {
                  const url = event.url;
                  const content = (
                    <>
                      <span className="agenda-title">{event.title}</span>
                      <span className="agenda-meta">
                        <span className="agenda-date">{eventTimeLabel(event)}</span>
                        {event.reminders.length > 0 && (
                          <Bell size={11} aria-label={t('shell.agendaPanel.reminder')} />
                        )}
                        <span
                          className="agenda-source"
                          title={
                            severalGoogleAccounts ? (event.accountEmail ?? undefined) : undefined
                          }
                        >
                          {event.calendarName}
                        </span>
                      </span>
                    </>
                  );
                  return (
                    <div
                      key={event.id}
                      className={`agenda-item gcal-item${event.tentative ? ' tentative' : ''}`}
                      style={{ '--gcal-color': event.color ?? undefined } as CSSProperties}
                    >
                      <span className="gcal-dot" aria-hidden />
                      {url ? (
                        <button
                          className="agenda-main"
                          title={t('shell.agendaPanel.openInGoogle')}
                          onClick={() => void openExternal(url)}
                        >
                          {content}
                        </button>
                      ) : (
                        <span className="agenda-main">{content}</span>
                      )}
                    </div>
                  );
                })}
              </div>
            ))}
          </section>
        )}
        {extras && assignedOn && (
          <JiraIssueSection
            title={t('shell.agendaPanel.jiraUndated')}
            icon={<UserRound size={12} />}
            issues={undated}
          />
        )}
        {extras && (
          <JiraIssueSection
            title={t('shell.agendaPanel.jiraMentioned')}
            icon={<AtSign size={12} />}
            issues={jiraTasks}
          />
        )}
      </div>
    </div>
  );
}

/**
 * D'où vient une tâche : sa page ; pour une tâche du contenu d'une ligne (ADR 0021 §5), sa base
 * et sa ligne, dont le titre et l'icône se lisent dans le cœur (`useRowLabel`, un appel pour
 * toute la liste). `withPage` : la base est nommée (pas dans la liste « Par page », dont l'en-tête
 * la nomme déjà).
 */
function TaskSource({
  page,
  sourceRow,
  withPage,
}: {
  page: PageSummary;
  sourceRow?: string;
  withPage: boolean;
}) {
  const t = useT();
  const row = useRowLabel(sourceRow ? page.id : null, sourceRow ?? null);
  return (
    <span className="agenda-source">
      {withPage && (
        <>
          <PageIcon kind={page.kind} icon={page.icon} size={11} />
          <span className={`agenda-source-name${sourceRow ? ' agenda-source-base' : ''}`}>
            {page.title || t('common.untitled')}
          </span>
        </>
      )}
      {sourceRow && row !== undefined && (
        <>
          {withPage && <ChevronRight size={11} aria-hidden />}
          {row?.icon && <RowIcon icon={row.icon} size={11} />}
          <span className="agenda-source-name">{row?.title || t('database.untitled')}</span>
        </>
      )}
    </span>
  );
}
