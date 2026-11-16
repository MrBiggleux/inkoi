import { BellOff, ExternalLink, Eye, RefreshCw } from 'lucide-react';
import { Select } from '@/bestiaire/Select';
import { Setting, Switch } from '@/components/ui';
import { describeError, useT } from '@/i18n';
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
  const t = useT();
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
      <h4>{t('confluence.watch.title')}</h4>
      {pages.length ? (
        <ul className="confluence-followed" aria-label={t('confluence.watch.listLabel')}>
          {pages.map((page) => (
            <li key={followId(page)} className="jira-site-row">
              <div className="grow">
                <strong>{page.title || t('connectors.untitled')}</strong>
                <small>
                  {page.siteName}
                  {page.version ? t('confluence.watch.version', { version: page.version }) : ''}
                  {page.remote && (
                    <>
                      {' · '}
                      <Eye size={11} aria-hidden /> {t('confluence.watch.remote')}
                    </>
                  )}
                </small>
              </div>
              <button
                className="icon-btn"
                title={t('confluence.page.openInConfluence')}
                aria-label={t('confluence.watch.openPage', { title: page.title })}
                onClick={() => void openExternal(page.url)}
              >
                <ExternalLink size={14} />
              </button>
              <button className="btn small" onClick={() => remove(page)}>
                <BellOff size={13} /> {t('confluence.watch.unfollow')}
              </button>
            </li>
          ))}
        </ul>
      ) : (
        <p className="hint">{t('confluence.watch.empty')}</p>
      )}
      <Setting title={t('confluence.watch.poll')} desc={t('confluence.watch.pollHint')}>
        <Switch
          on={settings.enabled}
          label={t('confluence.watch.poll')}
          onChange={(enabled) => void saveSettings({ enabled })}
        />
      </Setting>
      {settings.enabled && (
        <>
          <Setting title={t('connectors.watch.frequency')}>
            <Select
              value={String(settings.intervalMinutes)}
              onChange={(value) => void saveSettings({ intervalMinutes: Number(value) })}
              aria-label={t('confluence.watch.frequencyLabel')}
              options={CONFLUENCE_WATCH_INTERVALS.map((m) => ({
                value: String(m),
                label:
                  m < 60
                    ? t('connectors.watch.everyMinutes', { count: m })
                    : t('connectors.watch.everyHour'),
              }))}
            />
          </Setting>
          <Setting title={t('confluence.watch.notify')} desc={t('confluence.watch.notifyHint')}>
            <Switch
              on={settings.notify}
              label={t('confluence.watch.notify')}
              onChange={(notify) => void saveSettings({ notify })}
            />
          </Setting>
          {pages.length > 0 && (
            <p className="jira-watch-status">
              {lastCheck
                ? t('connectors.watch.lastCheck', {
                    when: relativeTime(new Date(lastCheck).toISOString()),
                  })
                : t('connectors.watch.notChecked')}
              {error && <span className="jira-error"> {error}</span>}
              <button className="btn small" disabled={checking} onClick={() => void check()}>
                <RefreshCw size={13} className={checking ? 'spin' : ''} />{' '}
                {t('connectors.watch.checkNow')}
              </button>
            </p>
          )}
        </>
      )}
    </div>
  );
}
