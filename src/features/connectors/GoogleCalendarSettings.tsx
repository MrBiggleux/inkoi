import { Check, ExternalLink, LogIn, LogOut, Plus, RefreshCw, Trash2, X } from 'lucide-react';
import { useState, type CSSProperties } from 'react';
import { askConfirm } from '@/bestiaire/confirm';
import { Select } from '@/bestiaire/Select';
import { Setting, Switch } from '@/components/ui';
import { describeError, useT } from '@/i18n';
import {
  isGoogleClientId,
  isGoogleFeedUrl,
  useGoogleCalendar,
  type GoogleCalendarFeed,
} from '@/lib/googleCalendar';
import { openExternal } from '@/lib/links';
import { relativeTime } from '@/lib/time';
import { GOOGLE_WATCH_INTERVALS, useGoogleCalendarWatch } from '@/store/googleCalendarWatch';
import { toast } from '@/store/toasts';
import '@/features/jira/jira.css';
import '@/features/googleCalendar/googleCalendar.css';
import './googleCalendar.css';

/** Pages de la console Google Cloud citées par le guide. */
const CONSOLE = {
  project: 'https://console.cloud.google.com/projectcreate',
  api: 'https://console.cloud.google.com/apis/library/calendar-json.googleapis.com',
  consent: 'https://console.cloud.google.com/auth/overview',
  audience: 'https://console.cloud.google.com/auth/audience',
  clients: 'https://console.cloud.google.com/auth/clients',
};

function Link({ href, children }: { href: string; children: string }) {
  return (
    <button type="button" className="link-btn" onClick={() => void openExternal(href)}>
      {children} <ExternalLink size={11} aria-hidden />
    </button>
  );
}

/** Guide pas à pas : l'identifiant client vient du projet Google Cloud de l'utilisateur. */
function ClientGuide({ open }: { open: boolean }) {
  const t = useT();
  // Chaque étape est découpée autour de ses liens, dans l'ordre de la phrase.
  return (
    <details className="gcal-guide" open={open}>
      <summary>{t('googleCalendar.guide.summary')}</summary>
      <p className="hint">{t('googleCalendar.guide.intro')}</p>
      <ol>
        <li>
          <Link href={CONSOLE.project}>{t('googleCalendar.guide.projectLink')}</Link>
          {t('googleCalendar.guide.projectAfter')}
        </li>
        <li>
          {t('googleCalendar.guide.apiBefore')}
          <Link href={CONSOLE.api}>{t('googleCalendar.guide.apiLink')}</Link>
          {t('googleCalendar.guide.apiAfter')}
        </li>
        <li>
          <Link href={CONSOLE.consent}>{t('googleCalendar.guide.consentLink')}</Link>
          {t('googleCalendar.guide.consentMiddle')}
          <Link href={CONSOLE.audience}>{t('googleCalendar.guide.audienceLink')}</Link>
          {t('googleCalendar.guide.audienceAfter')}
        </li>
        <li>
          <Link href={CONSOLE.clients}>{t('googleCalendar.guide.clientLink')}</Link>
          {t('googleCalendar.guide.clientMiddle')}
          <strong>{t('googleCalendar.guide.clientType')}</strong>
          {t('googleCalendar.guide.clientAfter')}
        </li>
        <li>{t('googleCalendar.guide.copy')}</li>
      </ol>
      <p className="hint">{t('googleCalendar.guide.testing')}</p>
    </details>
  );
}

/** Identifiant client OAuth, puis connexion au compte. */
function AccountSection() {
  const t = useT();
  const config = useGoogleCalendar((s) => s.config);
  const connecting = useGoogleCalendar((s) => s.connecting);
  const { save, connect, cancelConnect, disconnect, refreshCalendars } =
    useGoogleCalendar.getState();
  const [clientId, setClientId] = useState(config.client.id);
  const [secret, setSecret] = useState('');
  const [saving, setSaving] = useState(false);
  const [reading, setReading] = useState(false);
  const saved = !!config.client.id && clientId.trim() === config.client.id && !secret;

  const saveClient = async () => {
    setSaving(true);
    try {
      await save({ client: { id: clientId.trim(), secret } });
      setSecret('');
    } catch (e) {
      toast(describeError(e), 'error');
    } finally {
      setSaving(false);
    }
  };

  const start = async () => {
    try {
      await connect();
      toast(t('googleCalendar.account.connected'), 'success');
    } catch (e) {
      toast(describeError(e), 'error');
    }
  };

  const stop = async () => {
    const ok = await askConfirm({
      title: t('googleCalendar.account.disconnectTitle'),
      message: t('googleCalendar.account.disconnectMessage'),
      confirmLabel: t('googleCalendar.account.disconnect'),
      danger: true,
    });
    if (!ok) return;
    try {
      const revoked = await disconnect();
      if (!revoked) toast(t('googleCalendar.account.notRevoked'), 'error');
    } catch (e) {
      toast(describeError(e), 'error');
    }
  };

  if (config.connected)
    return (
      <section className="gcal-section" aria-labelledby="gcal-account">
        <h4 id="gcal-account">{t('googleCalendar.account.title')}</h4>
        <div className="jira-site-row">
          <div className="grow">
            <strong>{config.account?.email ?? t('googleCalendar.account.connectedAccount')}</strong>
            <small>{t('googleCalendar.account.readOnly')}</small>
          </div>
          <button className="btn small" onClick={() => void stop()}>
            <LogOut size={13} aria-hidden /> {t('googleCalendar.account.disconnect')}
          </button>
        </div>
        <div className="gcal-calendars-head">
          <h5>{t('googleCalendar.account.calendars')}</h5>
          <button
            className="btn ghost small"
            disabled={reading}
            onClick={() => {
              setReading(true);
              refreshCalendars()
                .catch((e: unknown) => toast(describeError(e), 'error'))
                .finally(() => setReading(false));
            }}
          >
            <RefreshCw size={13} className={reading ? 'spin' : ''} aria-hidden />{' '}
            {t('googleCalendar.account.reload')}
          </button>
        </div>
        <ul className="gcal-calendars">
          {config.calendars.map((calendar) => (
            <li key={calendar.id}>
              <label className="gcal-calendar">
                <input
                  type="checkbox"
                  checked={calendar.selected}
                  onChange={(e) =>
                    void save({
                      calendars: config.calendars.map((c) =>
                        c.id === calendar.id ? { ...c, selected: e.target.checked } : c,
                      ),
                    }).catch((error: unknown) => toast(describeError(error), 'error'))
                  }
                />
                {/* Couleur de l'agenda, donnée par Google : variable locale, effacée en
                    contraste élevé (googleCalendar.css). */}
                <span
                  className="gcal-dot"
                  style={{ '--gcal-color': calendar.color ?? undefined } as CSSProperties}
                  aria-hidden
                />
                <span className="grow">{calendar.name}</span>
                {calendar.primary && (
                  <small className="faint">{t('googleCalendar.account.primary')}</small>
                )}
              </label>
            </li>
          ))}
        </ul>
      </section>
    );

  return (
    <section className="gcal-section" aria-labelledby="gcal-account">
      <h4 id="gcal-account">{t('googleCalendar.account.title')}</h4>
      <ClientGuide open={!config.client.id} />
      <form
        className="jira-form"
        onSubmit={(e) => {
          e.preventDefault();
          void saveClient();
        }}
      >
        <label className="field full">
          <span>{t('googleCalendar.account.clientId')}</span>
          <input
            className="input mono"
            required
            spellCheck={false}
            placeholder="123456789-abc….apps.googleusercontent.com"
            value={clientId}
            onChange={(e) => setClientId(e.target.value)}
            aria-invalid={!!clientId.trim() && !isGoogleClientId(clientId)}
          />
        </label>
        <label className="field full">
          <span>{t('googleCalendar.account.clientSecret')}</span>
          <input
            className="input mono"
            type="password"
            autoComplete="off"
            placeholder={
              config.client.hasSecret ? t('googleCalendar.account.secretSaved') : 'GOCSPX-…'
            }
            value={secret}
            onChange={(e) => setSecret(e.target.value)}
          />
        </label>
        <p className="hint full">{t('googleCalendar.account.secretHint')}</p>
        <div className="row full">
          {!saved && (
            <button
              className="btn small"
              type="submit"
              disabled={saving || !isGoogleClientId(clientId)}
            >
              <Check size={13} aria-hidden />{' '}
              {saving ? t('connectors.saving') : t('connectors.save')}
            </button>
          )}
          {connecting ? (
            <>
              <span className="gcal-waiting" role="status">
                <RefreshCw size={13} className="spin" aria-hidden />{' '}
                {t('googleCalendar.account.waiting')}
              </span>
              <button
                className="btn ghost small"
                type="button"
                onClick={() => void cancelConnect()}
              >
                <X size={13} aria-hidden /> {t('connectors.cancel')}
              </button>
            </>
          ) : (
            <button
              className="btn primary small"
              type="button"
              disabled={!saved}
              title={saved ? undefined : t('googleCalendar.account.saveClientFirst')}
              onClick={() => void start()}
            >
              <LogIn size={13} aria-hidden /> {t('googleCalendar.account.connect')}
            </button>
          )}
        </div>
      </form>
    </section>
  );
}

/** Adresses iCal secrètes : un agenda en lecture seule, sans compte ni OAuth. */
function FeedsSection() {
  const t = useT();
  const feeds = useGoogleCalendar((s) => s.config.feeds);
  const save = useGoogleCalendar((s) => s.save);
  const [adding, setAdding] = useState(false);
  const [name, setName] = useState('');
  const [url, setUrl] = useState('');

  const add = async () => {
    try {
      await save({ feeds: [...feeds, { id: '', name: name.trim(), secret: url.trim() }] });
      setAdding(false);
      setName('');
      setUrl('');
    } catch (e) {
      toast(describeError(e), 'error');
    }
  };

  const remove = async (feed: GoogleCalendarFeed) => {
    const ok = await askConfirm({
      title: t('googleCalendar.feeds.removeTitle', { name: feed.name }),
      message: t('googleCalendar.feeds.removeMessage'),
      confirmLabel: t('googleCalendar.feeds.remove'),
      danger: true,
    });
    if (ok) await save({ feeds: feeds.filter((f) => f.id !== feed.id) });
  };

  return (
    <section className="gcal-section" aria-labelledby="gcal-feeds">
      <h4 id="gcal-feeds">{t('googleCalendar.feeds.title')}</h4>
      <p className="hint">{t('googleCalendar.feeds.hint')}</p>
      <div className="jira-sites">
        {feeds.map((feed) => (
          <div key={feed.id} className="jira-site-row">
            <div className="grow">
              <strong>{feed.name}</strong>
              <small>{t('googleCalendar.feeds.secretAddress')}</small>
            </div>
            <button
              className="icon-btn"
              title={t('googleCalendar.feeds.remove')}
              aria-label={t('googleCalendar.feeds.removeLabel', { name: feed.name })}
              onClick={() => void remove(feed)}
            >
              <Trash2 size={14} aria-hidden />
            </button>
          </div>
        ))}
      </div>
      {adding ? (
        <form
          className="jira-form"
          onSubmit={(e) => {
            e.preventDefault();
            void add();
          }}
        >
          <label className="field full">
            <span>{t('googleCalendar.feeds.url')}</span>
            <input
              className="input mono"
              autoFocus
              required
              type="password"
              autoComplete="off"
              placeholder="https://calendar.google.com/calendar/ical/…/private-…/basic.ics"
              value={url}
              onChange={(e) => setUrl(e.target.value)}
              aria-invalid={!!url.trim() && !isGoogleFeedUrl(url)}
            />
          </label>
          <label className="field full">
            <span>{t('googleCalendar.feeds.name')}</span>
            <input
              className="input"
              placeholder={t('googleCalendar.feeds.namePlaceholder')}
              value={name}
              onChange={(e) => setName(e.target.value)}
            />
          </label>
          <div className="row full">
            <button className="btn primary small" type="submit" disabled={!isGoogleFeedUrl(url)}>
              <Check size={13} aria-hidden /> {t('connectors.add')}
            </button>
            <button className="btn ghost small" type="button" onClick={() => setAdding(false)}>
              <X size={13} aria-hidden /> {t('connectors.cancel')}
            </button>
          </div>
        </form>
      ) : (
        <button className="btn small gcal-add" onClick={() => setAdding(true)}>
          <Plus size={13} aria-hidden /> {t('googleCalendar.feeds.add')}
        </button>
      )}
    </section>
  );
}

/** Synchronisation espacée, réglable et désactivable. */
function WatchSection() {
  const t = useT();
  const settings = useGoogleCalendarWatch((s) => s.settings);
  const saveSettings = useGoogleCalendarWatch((s) => s.saveSettings);
  const lastSync = useGoogleCalendarWatch((s) => s.lastSync);
  const error = useGoogleCalendarWatch((s) => s.error);
  const syncing = useGoogleCalendarWatch((s) => s.syncing);
  const sync = useGoogleCalendarWatch((s) => s.sync);

  return (
    <section className="jira-watch-settings" aria-labelledby="gcal-watch">
      <h4 id="gcal-watch">{t('googleCalendar.watch.title')}</h4>
      <Setting
        title={t('googleCalendar.watch.background')}
        desc={t('googleCalendar.watch.backgroundHint')}
      >
        <Switch
          on={settings.enabled}
          label={t('googleCalendar.watch.backgroundLabel')}
          onChange={(enabled) => void saveSettings({ enabled })}
        />
      </Setting>
      {settings.enabled && (
        <Setting title={t('connectors.watch.frequency')}>
          <Select
            value={String(settings.intervalMinutes)}
            onChange={(value) => void saveSettings({ intervalMinutes: Number(value) })}
            aria-label={t('googleCalendar.watch.frequencyLabel')}
            options={GOOGLE_WATCH_INTERVALS.map((m) => ({
              value: String(m),
              label:
                m < 60
                  ? t('connectors.watch.everyMinutes', { count: m })
                  : t('connectors.watch.everyHour'),
            }))}
          />
        </Setting>
      )}
      <Setting
        title={t('googleCalendar.watch.reminders')}
        desc={t('googleCalendar.watch.remindersHint')}
      >
        <Switch
          on={settings.reminders}
          label={t('googleCalendar.watch.remindersLabel')}
          onChange={(reminders) => void saveSettings({ reminders })}
        />
      </Setting>
      <Setting title={t('googleCalendar.watch.agenda')} desc={t('googleCalendar.watch.agendaHint')}>
        <Switch
          on={settings.agenda}
          label={t('googleCalendar.watch.agendaLabel')}
          onChange={(agenda) => void saveSettings({ agenda })}
        />
      </Setting>
      <p className="jira-watch-status">
        {lastSync
          ? t('googleCalendar.watch.lastSync', { when: relativeTime(lastSync) })
          : t('googleCalendar.watch.notSynced')}
        {error && <span className="jira-error"> {error}</span>}
        <button className="btn small" disabled={syncing} onClick={() => void sync()}>
          <RefreshCw size={13} className={syncing ? 'spin' : ''} aria-hidden />{' '}
          {t('googleCalendar.watch.syncNow')}
        </button>
      </p>
    </section>
  );
}

/** Réglages du connecteur Google Agenda (lecture seule). */
export function GoogleCalendarSettings() {
  const hasSources = useGoogleCalendar((s) => s.config.connected || s.config.feeds.length > 0);
  const clientId = useGoogleCalendar((s) => s.config.client.id);
  return (
    <div className="gcal-settings">
      {/* Astuce React : changer `key` remonte le composant, ce qui réinitialise ses `useState`
          (ici le champ de l'identifiant, une fois les réglages relus). */}
      <AccountSection key={clientId} />
      <FeedsSection />
      {hasSources && <WatchSection />}
    </div>
  );
}
