import { RefreshCw } from 'lucide-react';
import { Select } from '@/bestiaire/Select';
import { Setting, Switch } from '@/components/ui';
import { useJira } from '@/lib/jira';
import { relativeTime } from '@/lib/time';
import { useJiraWatch, WATCH_INTERVALS } from '@/store/jiraWatch';

/**
 * Réglages du suivi : interrogation espacée de « Mes tickets », notifications des nouvelles
 * assignations et mentions dans les tâches. Composant autonome, pour rejoindre la fenêtre
 * des réglages (#166) sans modification.
 */
export function JiraWatchSettings() {
  const settings = useJiraWatch((s) => s.settings);
  const saveSettings = useJiraWatch((s) => s.saveSettings);
  const lastCheck = useJiraWatch((s) => s.lastCheck);
  const error = useJiraWatch((s) => s.error);
  const checking = useJiraWatch((s) => s.checking);
  const check = useJiraWatch((s) => s.check);
  const hasAccount = useJira((s) => s.sites.some((site) => site.auth.type !== 'none'));

  return (
    <div className="jira-watch-settings">
      <h4>Suivi de mes tickets</h4>
      <Setting
        title="Interroger Jira en arrière-plan"
        desc="Mes tickets assignés et mes mentions, pour les sites avec un compte. Suspendu hors ligne et quand la fenêtre est cachée."
      >
        <Switch
          on={settings.enabled}
          label="Interroger Jira en arrière-plan"
          onChange={(enabled) => void saveSettings({ enabled })}
        />
      </Setting>
      {settings.enabled && (
        <>
          <Setting title="Fréquence">
            <Select
              value={String(settings.intervalMinutes)}
              onChange={(value) => void saveSettings({ intervalMinutes: Number(value) })}
              aria-label="Fréquence d'interrogation"
              options={WATCH_INTERVALS.map((m) => ({
                value: String(m),
                label: m < 60 ? `Toutes les ${m} minutes` : 'Toutes les heures',
              }))}
            />
          </Setting>
          <Setting
            title="Notifier les nouvelles assignations"
            desc="Notification du système quand un ticket vous est assigné."
          >
            <Switch
              on={settings.notify}
              label="Notifier les nouvelles assignations"
              onChange={(notify) => void saveSettings({ notify })}
            />
          </Setting>
          <Setting
            title="Mentions dans les tâches"
            desc="Tickets en cours où vous êtes mentionné, dans le panneau Tâches. Rien n'est envoyé à Jira."
          >
            <Switch
              on={settings.mentions}
              label="Mentions dans les tâches"
              onChange={(mentions) => void saveSettings({ mentions })}
            />
          </Setting>
          <p className="jira-watch-status">
            {!hasAccount
              ? 'Ajoutez les identifiants d’un site pour suivre vos tickets.'
              : lastCheck
                ? `Dernière vérification ${relativeTime(new Date(lastCheck).toISOString())}`
                : 'Pas encore vérifié.'}
            {error && <span className="jira-error"> {error}</span>}
            {hasAccount && (
              <button className="btn small" disabled={checking} onClick={() => void check()}>
                <RefreshCw size={13} className={checking ? 'spin' : ''} /> Vérifier maintenant
              </button>
            )}
          </p>
        </>
      )}
    </div>
  );
}
