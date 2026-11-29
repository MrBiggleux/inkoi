import { Check, ExternalLink, LogIn, LogOut, Plus, RefreshCw, Trash2, X } from 'lucide-react';
import { useEffect, useRef, useState, type CSSProperties } from 'react';
import { askConfirm } from '@/bestiaire/confirm';
import { Select } from '@/bestiaire/Select';
import { Setting, Switch } from '@/components/ui';
import { describeError, useT } from '@/i18n';
import {
  isGoogleClientId,
  isGoogleFeedUrl,
  useGoogleCalendar,
  type GoogleCalendarAccount,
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

/** Attente du retour du navigateur, avec de quoi annuler. */
function Waiting({ onCancel, testUsers }: { onCancel: () => void; testUsers?: boolean }) {
  const t = useT();
  return (
    <>
      <span className="gcal-waiting" role="status">
        <RefreshCw size={13} className="spin" aria-hidden /> {t('googleCalendar.account.waiting')}
      </span>
      {/* Le bouton cliqué a disparu : le focus passe ici plutôt que de retomber sur <body>. */}
      <button className="btn ghost small" type="button" autoFocus onClick={onCancel}>
        <X size={13} aria-hidden /> {t('connectors.cancel')}
      </button>
      {testUsers && (
        <p className="hint gcal-test-users">
          {t('googleCalendar.account.testUsersBefore')}
          <Link href={CONSOLE.audience}>{t('googleCalendar.guide.audienceLink')}</Link>
          {t('googleCalendar.account.testUsersAfter')}
        </p>
      )}
    </>
  );
}

/** Un compte connecté : son état, ses actions et ses agendas à cocher. */
function AccountCard({
  account,
  others,
  busy,
  onReconnect,
  onDisconnect,
}: {
  account: GoogleCalendarAccount;
  /** Les autres comptes : un agenda coché chez l'un d'eux n'apparaît qu'une fois. */
  others: GoogleCalendarAccount[];
  /** Une connexion est en cours : pas de seconde page de consentement. */
  busy: boolean;
  onReconnect: (account: GoogleCalendarAccount) => void;
  onDisconnect: (account: GoogleCalendarAccount) => void;
}) {
  const t = useT();
  const { selectCalendar, refreshCalendars } = useGoogleCalendar.getState();
  const [reading, setReading] = useState(false);
  const name = account.email ?? t('googleCalendar.account.connectedAccount');
  // Sans jeton : Google l'a refusé, ou le trousseau ne l'a pas rendu ; ce n'est pas le même
  // remède, la ligne dit lequel.
  const hint = account.hasToken
    ? t('googleCalendar.account.readOnly')
    : account.accessLost
      ? t('googleCalendar.account.reconnectHint')
      : t('googleCalendar.account.unreadableHint');

  const reload = () => {
    setReading(true);
    refreshCalendars(account.id)
      .catch((e: unknown) => toast(describeError(e), 'error'))
      .finally(() => setReading(false));
  };

  return (
    <div className="gcal-account" role="group" aria-label={name}>
      <div className="gcal-account-head">
        <div className="grow">
          <span className="gcal-account-name">
            <strong title={name}>{name}</strong>
            {!account.hasToken && (
              <span className="tag" data-color="orange">
                {t('googleCalendar.account.reconnectTag')}
              </span>
            )}
          </span>
          <small className={account.hasToken ? undefined : 'wrap'}>{hint}</small>
        </div>
        <div className="gcal-account-actions">
          {account.hasToken ? (
            <button
              className="icon-btn"
              title={t('googleCalendar.account.reload')}
              aria-label={t('googleCalendar.account.reloadLabel', { account: name })}
              disabled={reading}
              onClick={reload}
            >
              <RefreshCw size={14} className={reading ? 'spin' : ''} aria-hidden />
            </button>
          ) : (
            <button
              className="btn small"
              aria-label={t('googleCalendar.account.reconnectLabel', { account: name })}
              disabled={busy}
              onClick={() => onReconnect(account)}
            >
              <LogIn size={13} aria-hidden /> {t('googleCalendar.account.reconnect')}
            </button>
          )}
          <button
            className="icon-btn"
            title={t('googleCalendar.account.disconnect')}
            aria-label={t('googleCalendar.account.disconnectLabel', { account: name })}
            onClick={() => onDisconnect(account)}
          >
            <LogOut size={14} aria-hidden />
          </button>
        </div>
      </div>
      <ul
        className="gcal-calendars"
        aria-label={t('googleCalendar.account.calendars', { account: name })}
      >
        {account.calendars.map((calendar) => {
          // Coché aussi dans un autre compte : il n'est lu et affiché qu'une fois.
          const shared = others.find((other) =>
            other.calendars.some((c) => c.id === calendar.id && c.selected),
          );
          return (
            <li key={calendar.id}>
              <label className="gcal-calendar">
                <input
                  type="checkbox"
                  checked={calendar.selected}
                  onChange={(e) =>
                    void selectCalendar(account.id, calendar.id, e.target.checked).catch(
                      (error: unknown) => toast(describeError(error), 'error'),
                    )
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
                {shared && (
                  <small className="faint">
                    {t('googleCalendar.account.alsoIn', {
                      account: shared.email ?? t('googleCalendar.account.connectedAccount'),
                    })}
                  </small>
                )}
              </label>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

/**
 * Comptes Google : l'identifiant client OAuth tant qu'aucun compte n'est connecté, puis la liste
 * des comptes, chacun avec ses agendas. Tous les comptes passent par le même client.
 */
function AccountsSection() {
  const t = useT();
  const config = useGoogleCalendar((s) => s.config);
  const connecting = useGoogleCalendar((s) => s.connecting);
  const { save, connect, cancelConnect, disconnect } = useGoogleCalendar.getState();
  const [clientId, setClientId] = useState(config.client.id);
  const [secret, setSecret] = useState('');
  const [saving, setSaving] = useState(false);
  const saved = !!config.client.id && clientId.trim() === config.client.id && !secret;
  const accounts = config.accounts;

  /*
   * Le bouton qui avait le focus peut disparaître : « Annuler » à la fin d'une connexion,
   * « Reconnecter » une fois le compte reconnecté, la ligne d'un compte déconnecté. Le focus
   * revient alors sur le bouton de connexion (ou le champ de l'identifiant s'il est encore
   * inactif), jamais sur <body>.
   *
   * Astuce React : un `useRef` garde une valeur d'un rendu à l'autre sans redessiner, comme un
   * champ privé d'un composant Angular ; `mounted` évite ici de prendre le focus à l'ouverture.
   */
  const connectButton = useRef<HTMLButtonElement>(null);
  const clientField = useRef<HTMLInputElement>(null);
  const mounted = useRef(false);
  useEffect(() => {
    if (!mounted.current) {
      mounted.current = true;
      return;
    }
    if (connecting) return;
    const active = document.activeElement;
    if (active && active !== document.body) return;
    const button = connectButton.current;
    (button && !button.disabled ? button : clientField.current)?.focus();
  }, [connecting, accounts.length]);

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

  const start = async (accountId?: string) => {
    try {
      const account = await connect(accountId);
      toast(
        t('googleCalendar.account.connected', {
          account: account?.email ?? t('googleCalendar.account.connectedAccount'),
        }),
        'success',
      );
    } catch (e) {
      toast(describeError(e), 'error');
    }
  };

  const stop = async (account: GoogleCalendarAccount) => {
    const ok = await askConfirm({
      title: t('googleCalendar.account.disconnectTitle', {
        account: account.email ?? t('googleCalendar.account.connectedAccount'),
      }),
      // Sans jeton, rien ne peut être révoqué d'ici : la confirmation ne le promet pas.
      message: account.hasToken
        ? t('googleCalendar.account.disconnectMessage')
        : t('googleCalendar.account.disconnectMessageNoToken'),
      confirmLabel: t('googleCalendar.account.disconnect'),
      danger: true,
    });
    if (!ok) return;
    try {
      const outcome = await disconnect(account.id);
      if (outcome === 'unreachable') toast(t('googleCalendar.account.notRevoked'), 'error');
      if (outcome === 'noToken') toast(t('googleCalendar.account.notRevokedNoToken'), 'error');
    } catch (e) {
      toast(describeError(e), 'error');
    }
  };

  if (accounts.length > 0)
    return (
      <section className="gcal-section" aria-labelledby="gcal-account">
        <h4 id="gcal-account">{t('googleCalendar.account.title')}</h4>
        <div className="gcal-accounts">
          {accounts.map((account) => (
            <AccountCard
              key={account.id}
              account={account}
              others={accounts.filter((a) => a.id !== account.id)}
              busy={connecting}
              onReconnect={(a) => void start(a.id)}
              onDisconnect={(a) => void stop(a)}
            />
          ))}
        </div>
        <div className="row gcal-add">
          {connecting ? (
            <Waiting onCancel={() => void cancelConnect()} testUsers />
          ) : (
            <button ref={connectButton} className="btn small" onClick={() => void start()}>
              <Plus size={13} aria-hidden /> {t('googleCalendar.account.add')}
            </button>
          )}
        </div>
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
            ref={clientField}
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
            <Waiting onCancel={() => void cancelConnect()} />
          ) : (
            <button
              ref={connectButton}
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
        <div className="row gcal-add">
          <button className="btn small" onClick={() => setAdding(true)}>
            <Plus size={13} aria-hidden /> {t('googleCalendar.feeds.add')}
          </button>
        </div>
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
  const hasSources = useGoogleCalendar(
    (s) => s.config.accounts.length > 0 || s.config.feeds.length > 0,
  );
  const clientId = useGoogleCalendar((s) => s.config.client.id);
  return (
    <div className="gcal-settings">
      {/* Astuce React : changer `key` remonte le composant, ce qui réinitialise ses `useState`
          (ici le champ de l'identifiant, une fois les réglages relus). */}
      <AccountsSection key={clientId} />
      <FeedsSection />
      {hasSources && <WatchSection />}
    </div>
  );
}
