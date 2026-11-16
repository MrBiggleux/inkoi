import { RefreshCw } from 'lucide-react';
import { Select } from '@/bestiaire/Select';
import { Setting, Switch } from '@/components/ui';
import { useT } from '@/i18n';
import { useJira } from '@/lib/jira';
import { relativeTime } from '@/lib/time';
import { assignedReminders, useJiraWatch, WATCH_INTERVALS } from '@/store/jiraWatch';
import type { ReminderOffset } from '@/features/database/model';

/**
 * Réglages du suivi : interrogation espacée de « Mes tickets », notifications des nouvelles
 * assignations, tickets assignés et mentions dans les tâches. Composant autonome, pour rejoindre la fenêtre
 * des réglages (#166) sans modification.
 */
export function JiraWatchSettings() {
  const t = useT();
  const settings = useJiraWatch((s) => s.settings);
  const saveSettings = useJiraWatch((s) => s.saveSettings);
  const lastCheck = useJiraWatch((s) => s.lastCheck);
  const error = useJiraWatch((s) => s.error);
  const checking = useJiraWatch((s) => s.checking);
  const check = useJiraWatch((s) => s.check);
  const hasAccount = useJira((s) => s.sites.some((site) => site.auth.type !== 'none'));

  return (
    <div className="jira-watch-settings">
      <h4>{t('jira.watch.title')}</h4>
      <Setting title={t('jira.watch.poll')} desc={t('jira.watch.pollHint')}>
        <Switch
          on={settings.enabled}
          label={t('jira.watch.poll')}
          onChange={(enabled) => void saveSettings({ enabled })}
        />
      </Setting>
      {settings.enabled && (
        <>
          <Setting title={t('connectors.watch.frequency')}>
            <Select
              value={String(settings.intervalMinutes)}
              onChange={(value) => void saveSettings({ intervalMinutes: Number(value) })}
              aria-label={t('jira.watch.frequencyLabel')}
              options={WATCH_INTERVALS.map((m) => ({
                value: String(m),
                label:
                  m < 60
                    ? t('connectors.watch.everyMinutes', { count: m })
                    : t('connectors.watch.everyHour'),
              }))}
            />
          </Setting>
          <Setting title={t('jira.watch.notify')} desc={t('jira.watch.notifyHint')}>
            <Switch
              on={settings.notify}
              label={t('jira.watch.notify')}
              onChange={(notify) => void saveSettings({ notify })}
            />
          </Setting>
          <Setting title={t('jira.watch.assignedTasks')} desc={t('jira.watch.assignedTasksHint')}>
            <Switch
              on={settings.assignedTasks}
              label={t('jira.watch.assignedTasks')}
              onChange={(assignedTasks) => void saveSettings({ assignedTasks })}
            />
          </Setting>
          {settings.assignedTasks && (
            <Setting title={t('jira.watch.reminder')}>
              <Select
                value={settings.assignedReminder}
                onChange={(value) =>
                  void saveSettings({ assignedReminder: value as ReminderOffset })
                }
                aria-label={t('jira.watch.reminderLabel')}
                options={assignedReminders()}
              />
            </Setting>
          )}
          <Setting title={t('jira.watch.mentions')} desc={t('jira.watch.mentionsHint')}>
            <Switch
              on={settings.mentions}
              label={t('jira.watch.mentions')}
              onChange={(mentions) => void saveSettings({ mentions })}
            />
          </Setting>
          <p className="jira-watch-status">
            {!hasAccount
              ? t('jira.watch.noAccount')
              : lastCheck
                ? t('connectors.watch.lastCheck', {
                    when: relativeTime(new Date(lastCheck).toISOString()),
                  })
                : t('connectors.watch.notChecked')}
            {error && <span className="jira-error"> {error}</span>}
            {hasAccount && (
              <button className="btn small" disabled={checking} onClick={() => void check()}>
                <RefreshCw size={13} className={checking ? 'spin' : ''} />{' '}
                {t('connectors.watch.checkNow')}
              </button>
            )}
          </p>
        </>
      )}
    </div>
  );
}
