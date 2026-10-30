import { Check, ExternalLink, LogIn, LogOut, Plus, RefreshCw, Trash2, X } from 'lucide-react';
import { useState, type CSSProperties } from 'react';
import { askConfirm } from '@/bestiaire/confirm';
import { Select } from '@/bestiaire/Select';
import { Setting, Switch } from '@/components/ui';
import { describeError } from '@/lib/backend';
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
  return (
    <details className="gcal-guide" open={open}>
      <summary>Créer votre identifiant client Google (une fois, environ 5 minutes)</summary>
      <p className="hint">
        Notylus ne passe par aucun serveur : il se connecte à Google avec un identifiant qui vous
        appartient, créé dans votre propre projet Google Cloud (gratuit).
      </p>
      <ol>
        <li>
          <Link href={CONSOLE.project}>Créez un projet</Link> dans la console Google Cloud (nom
          libre, par exemple « Notylus »).
        </li>
        <li>
          Dans ce projet, <Link href={CONSOLE.api}>activez l'API Google Calendar</Link>.
        </li>
        <li>
          <Link href={CONSOLE.consent}>Configurez l'écran de consentement</Link> : type
          d'utilisateurs « Externe », votre adresse comme adresse d'assistance. Puis, dans{' '}
          <Link href={CONSOLE.audience}>Audience</Link>, ajoutez votre adresse Gmail parmi les
          utilisateurs test.
        </li>
        <li>
          <Link href={CONSOLE.clients}>Créez un client OAuth</Link> de type{' '}
          <strong>Application de bureau</strong>.
        </li>
        <li>Copiez l'identifiant client et le code secret du client ci-dessous.</li>
      </ol>
      <p className="hint">
        Tant que l'application reste « En test », Google demande de se reconnecter tous les 7 jours.
        Pour l'éviter, publiez-la (Audience → « Publier l'application ») : Google affichera alors «
        Application non validée » à la connexion ; c'est votre propre projet, vous pouvez continuer
        (« Paramètres avancés »). Seule la lecture des agendas est demandée.
      </p>
    </details>
  );
}

/** Identifiant client OAuth, puis connexion au compte. */
function AccountSection() {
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
      toast('Google Agenda est connecté', 'success');
    } catch (e) {
      toast(describeError(e), 'error');
    }
  };

  const stop = async () => {
    const ok = await askConfirm({
      title: 'Déconnecter Google Agenda ?',
      message:
        'L’accès est révoqué chez Google, et les évènements gardés pour la lecture hors ligne sont effacés. Les adresses iCal restent.',
      confirmLabel: 'Déconnecter',
      danger: true,
    });
    if (!ok) return;
    try {
      const revoked = await disconnect();
      if (!revoked)
        toast(
          'Compte oublié, mais Google n’a pas pu être joint : retirez l’accès dans votre compte Google (Sécurité → Applications tierces).',
          'error',
        );
    } catch (e) {
      toast(describeError(e), 'error');
    }
  };

  if (config.connected)
    return (
      <section className="gcal-section" aria-labelledby="gcal-account">
        <h4 id="gcal-account">Compte Google</h4>
        <div className="jira-site-row">
          <div className="grow">
            <strong>{config.account?.email ?? 'Compte connecté'}</strong>
            <small>Lecture seule des agendas · jeton gardé dans le trousseau du système</small>
          </div>
          <button className="btn small" onClick={() => void stop()}>
            <LogOut size={13} aria-hidden /> Déconnecter
          </button>
        </div>
        <div className="gcal-calendars-head">
          <h5>Agendas affichés</h5>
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
            <RefreshCw size={13} className={reading ? 'spin' : ''} aria-hidden /> Relire la liste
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
                {calendar.primary && <small className="faint">principal</small>}
              </label>
            </li>
          ))}
        </ul>
      </section>
    );

  return (
    <section className="gcal-section" aria-labelledby="gcal-account">
      <h4 id="gcal-account">Compte Google</h4>
      <ClientGuide open={!config.client.id} />
      <form
        className="jira-form"
        onSubmit={(e) => {
          e.preventDefault();
          void saveClient();
        }}
      >
        <label className="field full">
          <span>Identifiant client</span>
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
          <span>Code secret du client</span>
          <input
            className="input mono"
            type="password"
            autoComplete="off"
            placeholder={
              config.client.hasSecret ? 'Enregistré — laisser vide pour le garder' : 'GOCSPX-…'
            }
            value={secret}
            onChange={(e) => setSecret(e.target.value)}
          />
        </label>
        <p className="hint full">
          Rangés dans le trousseau du système, jamais dans un fichier. Google demande le code secret
          même aux applications de bureau ; la connexion est en plus protégée par PKCE.
        </p>
        <div className="row full">
          {!saved && (
            <button
              className="btn small"
              type="submit"
              disabled={saving || !isGoogleClientId(clientId)}
            >
              <Check size={13} aria-hidden /> {saving ? 'Enregistrement…' : 'Enregistrer'}
            </button>
          )}
          {connecting ? (
            <>
              <span className="gcal-waiting" role="status">
                <RefreshCw size={13} className="spin" aria-hidden /> Terminez la connexion dans
                votre navigateur…
              </span>
              <button
                className="btn ghost small"
                type="button"
                onClick={() => void cancelConnect()}
              >
                <X size={13} aria-hidden /> Annuler
              </button>
            </>
          ) : (
            <button
              className="btn primary small"
              type="button"
              disabled={!saved}
              title={saved ? undefined : 'Enregistrez d’abord l’identifiant client'}
              onClick={() => void start()}
            >
              <LogIn size={13} aria-hidden /> Se connecter à Google
            </button>
          )}
        </div>
      </form>
    </section>
  );
}

/** Adresses iCal secrètes : un agenda en lecture seule, sans compte ni OAuth. */
function FeedsSection() {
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
      title: `Retirer l’agenda ${feed.name} ?`,
      message: 'Ses évènements disparaissent du calendrier et des rappels.',
      confirmLabel: 'Retirer',
      danger: true,
    });
    if (ok) await save({ feeds: feeds.filter((f) => f.id !== feed.id) });
  };

  return (
    <section className="gcal-section" aria-labelledby="gcal-feeds">
      <h4 id="gcal-feeds">Sans compte : adresse iCal secrète</h4>
      <p className="hint">
        Dans Google Agenda : Paramètres → choisissez l’agenda → « Intégrer l’agenda » → « Adresse
        secrète au format iCal ». Lecture seule ; l’adresse est gardée dans le trousseau, comme un
        mot de passe.
      </p>
      <div className="jira-sites">
        {feeds.map((feed) => (
          <div key={feed.id} className="jira-site-row">
            <div className="grow">
              <strong>{feed.name}</strong>
              <small>Adresse iCal secrète · calendar.google.com</small>
            </div>
            <button
              className="icon-btn"
              title="Retirer"
              aria-label={`Retirer ${feed.name}`}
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
            <span>Adresse secrète au format iCal</span>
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
            <span>Nom affiché</span>
            <input
              className="input"
              placeholder="Agenda de la famille"
              value={name}
              onChange={(e) => setName(e.target.value)}
            />
          </label>
          <div className="row full">
            <button className="btn primary small" type="submit" disabled={!isGoogleFeedUrl(url)}>
              <Check size={13} aria-hidden /> Ajouter
            </button>
            <button className="btn ghost small" type="button" onClick={() => setAdding(false)}>
              <X size={13} aria-hidden /> Annuler
            </button>
          </div>
        </form>
      ) : (
        <button className="btn small gcal-add" onClick={() => setAdding(true)}>
          <Plus size={13} aria-hidden /> Ajouter une adresse iCal
        </button>
      )}
    </section>
  );
}

/** Synchronisation espacée, réglable et désactivable. */
function WatchSection() {
  const settings = useGoogleCalendarWatch((s) => s.settings);
  const saveSettings = useGoogleCalendarWatch((s) => s.saveSettings);
  const lastSync = useGoogleCalendarWatch((s) => s.lastSync);
  const error = useGoogleCalendarWatch((s) => s.error);
  const syncing = useGoogleCalendarWatch((s) => s.syncing);
  const sync = useGoogleCalendarWatch((s) => s.sync);

  return (
    <section className="jira-watch-settings" aria-labelledby="gcal-watch">
      <h4 id="gcal-watch">Synchronisation</h4>
      <Setting
        title="Synchroniser en arrière-plan"
        desc="Une requête par agenda, seulement pour les changements. Suspendu hors ligne et quand la fenêtre est cachée ; les évènements restent lisibles hors ligne."
      >
        <Switch
          on={settings.enabled}
          label="Synchroniser Google Agenda en arrière-plan"
          onChange={(enabled) => void saveSettings({ enabled })}
        />
      </Setting>
      {settings.enabled && (
        <Setting title="Fréquence">
          <Select
            value={String(settings.intervalMinutes)}
            onChange={(value) => void saveSettings({ intervalMinutes: Number(value) })}
            aria-label="Fréquence de synchronisation"
            options={GOOGLE_WATCH_INTERVALS.map((m) => ({
              value: String(m),
              label: m < 60 ? `Toutes les ${m} minutes` : 'Toutes les heures',
            }))}
          />
        </Setting>
      )}
      <Setting
        title="Rappels des évènements"
        desc="Les rappels « notification » de chaque évènement (sinon ceux de l’agenda), une seule fois, application ouverte."
      >
        <Switch
          on={settings.reminders}
          label="Rappels des évènements Google Agenda"
          onChange={(reminders) => void saveSettings({ reminders })}
        />
      </Setting>
      <Setting
        title="Dans le panneau Tâches et rappels"
        desc="Évènements du jour et des 7 prochains jours, à côté des tâches."
      >
        <Switch
          on={settings.agenda}
          label="Évènements Google Agenda dans le panneau Tâches et rappels"
          onChange={(agenda) => void saveSettings({ agenda })}
        />
      </Setting>
      <p className="jira-watch-status">
        {lastSync
          ? `Dernière synchronisation ${relativeTime(lastSync)}`
          : 'Pas encore synchronisé.'}
        {error && <span className="jira-error"> {error}</span>}
        <button className="btn small" disabled={syncing} onClick={() => void sync()}>
          <RefreshCw size={13} className={syncing ? 'spin' : ''} aria-hidden /> Synchroniser
          maintenant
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
