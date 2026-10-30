import { BellOff, ExternalLink, Eye, RefreshCw } from 'lucide-react';
import { Select } from '@/bestiaire/Select';
import { Setting, Switch } from '@/components/ui';
import { describeError } from '@/lib/backend';
import { openExternal } from '@/lib/links';
import { relativeTime } from '@/lib/time';
import {
  CONFLUENCE_WATCH_INTERVALS,
  followId,
  useConfluenceWatch,
  type FollowedPage,
} from '@/store/confluenceWatch';
import { toast } from '@/store/toasts';
import './confluence.css';

/**
 * Réglages du suivi : interrogation espacée des pages suivies, notifications, et liste des pages
 * suivies (retirer le suivi). Les pages se suivent depuis le menu d'une carte ou d'une liste.
 */
export function ConfluenceWatchSettings() {
  const settings = useConfluenceWatch((s) => s.settings);
  const saveSettings = useConfluenceWatch((s) => s.saveSettings);
  const pages = useConfluenceWatch((s) => s.pages);
  const unfollow = useConfluenceWatch((s) => s.unfollow);
  const lastCheck = useConfluenceWatch((s) => s.lastCheck);
  const error = useConfluenceWatch((s) => s.error);
  const checking = useConfluenceWatch((s) => s.checking);
  const check = useConfluenceWatch((s) => s.check);

  const remove = (page: FollowedPage) =>
    void unfollow(page).catch((e) => toast(describeError(e), 'error'));

  return (
    <div className="jira-watch-settings">
      <h4>Pages suivies</h4>
      {pages.length ? (
        <ul className="confluence-followed" aria-label="Pages Confluence suivies">
          {pages.map((page) => (
            <li key={followId(page)} className="jira-site-row">
              <div className="grow">
                <strong>{page.title || 'Sans titre'}</strong>
                <small>
                  {page.siteName}
                  {page.version ? ` · version ${page.version}` : ''}
                  {page.remote && (
                    <>
                      {' · '}
                      <Eye size={11} aria-hidden /> suivie aussi dans Confluence
                    </>
                  )}
                </small>
              </div>
              <button
                className="icon-btn"
                title="Ouvrir dans Confluence"
                aria-label={`Ouvrir ${page.title} dans Confluence`}
                onClick={() => void openExternal(page.url)}
              >
                <ExternalLink size={14} />
              </button>
              <button className="btn small" onClick={() => remove(page)}>
                <BellOff size={13} /> Ne plus suivre
              </button>
            </li>
          ))}
        </ul>
      ) : (
        <p className="hint">
          Aucune page suivie : choisissez « Suivre cette page » dans le menu d’une carte ou d’une
          liste Confluence (clic droit ou touche Menu).
        </p>
      )}
      <Setting
        title="Vérifier les pages suivies en arrière-plan"
        desc="Une seule requête pour toutes les pages suivies d’un site. Suspendu hors ligne et quand la fenêtre est cachée."
      >
        <Switch
          on={settings.enabled}
          label="Vérifier les pages suivies en arrière-plan"
          onChange={(enabled) => void saveSettings({ enabled })}
        />
      </Setting>
      {settings.enabled && (
        <>
          <Setting title="Fréquence">
            <Select
              value={String(settings.intervalMinutes)}
              onChange={(value) => void saveSettings({ intervalMinutes: Number(value) })}
              aria-label="Fréquence de vérification des pages suivies"
              options={CONFLUENCE_WATCH_INTERVALS.map((m) => ({
                value: String(m),
                label: m < 60 ? `Toutes les ${m} minutes` : 'Toutes les heures',
              }))}
            />
          </Setting>
          <Setting
            title="Notifier les modifications"
            desc="Notification du système quand quelqu’un d’autre modifie une page suivie ; vos propres modifications sont ignorées."
          >
            <Switch
              on={settings.notify}
              label="Notifier les modifications"
              onChange={(notify) => void saveSettings({ notify })}
            />
          </Setting>
          {pages.length > 0 && (
            <p className="jira-watch-status">
              {lastCheck
                ? `Dernière vérification ${relativeTime(new Date(lastCheck).toISOString())}`
                : 'Pas encore vérifié.'}
              {error && <span className="jira-error"> {error}</span>}
              <button className="btn small" disabled={checking} onClick={() => void check()}>
                <RefreshCw size={13} className={checking ? 'spin' : ''} /> Vérifier maintenant
              </button>
            </p>
          )}
        </>
      )}
    </div>
  );
}
