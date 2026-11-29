import { describe, expect, it } from 'vitest';
import {
  accountsToReconnect,
  hasGoogleSources,
  isGoogleClientId,
  isGoogleFeedUrl,
  sourcesKey,
  type GoogleCalendarConfig,
} from './googleCalendar';

const config: GoogleCalendarConfig = {
  client: { id: '1-a.apps.googleusercontent.com', secret: '' },
  accounts: [
    {
      id: 'account-1',
      email: 'moi@gmail.com',
      hasToken: true,
      calendars: [
        { id: 'moi@gmail.com', name: 'Moi', color: null, selected: true, primary: true },
        { id: 'autre', name: 'Autre', color: null, selected: false, primary: false },
      ],
    },
    {
      id: 'account-2',
      email: 'travail@gmail.com',
      hasToken: true,
      calendars: [
        { id: 'travail@gmail.com', name: 'Travail', color: null, selected: true, primary: true },
      ],
    },
  ],
  feeds: [],
  connected: true,
};

/** Les mêmes réglages, un compte modifié. */
const withAccount = (
  index: number,
  change: (account: GoogleCalendarConfig['accounts'][number]) => object,
): GoogleCalendarConfig => ({
  ...config,
  accounts: config.accounts.map((a, i) => (i === index ? { ...a, ...change(a) } : a)),
});

describe('Google Agenda', () => {
  it('adresses iCal : seulement l’adresse secrète de Google Agenda', () => {
    expect(
      isGoogleFeedUrl(
        'webcal://calendar.google.com/calendar/ical/x%40gmail.com/private-a/basic.ics',
      ),
    ).toBe(true);
    expect(isGoogleFeedUrl('https://evil.example/calendar/ical/x/basic.ics')).toBe(false);
    expect(isGoogleFeedUrl('http://calendar.google.com/calendar/ical/x/basic.ics')).toBe(false);
    expect(isGoogleFeedUrl('pas une adresse')).toBe(false);
  });

  it('identifiant client', () => {
    expect(isGoogleClientId(' 123-abc.apps.googleusercontent.com ')).toBe(true);
    expect(isGoogleClientId('GOCSPX-secret')).toBe(false);
  });

  it('cocher un agenda ou ajouter une adresse change ce qui est synchronisé', () => {
    const checked = withAccount(0, (a) => ({
      calendars: a.calendars.map((c) => ({ ...c, selected: true })),
    }));
    expect(sourcesKey(checked)).not.toBe(sourcesKey(config));
    expect(sourcesKey({ ...config })).toBe(sourcesKey(config));
    const withFeed = { ...config, feeds: [{ id: 'feed-1', name: 'F', secret: '' }] };
    expect(sourcesKey(withFeed)).not.toBe(sourcesKey(config));
  });

  it('ajouter, retirer ou reconnecter un compte change ce qui est synchronisé', () => {
    const one = { ...config, accounts: config.accounts.slice(0, 1) };
    expect(sourcesKey(one)).not.toBe(sourcesKey(config));
    // Accès retiré puis rendu : la synchronisation repart dès la reconnexion.
    const revoked = withAccount(1, () => ({ hasToken: false }));
    expect(sourcesKey(revoked)).not.toBe(sourcesKey(config));
    expect(accountsToReconnect(revoked).map((a) => a.id)).toEqual(['account-2']);
    expect(accountsToReconnect(config)).toEqual([]);
  });

  it('un compte à reconnecter reste une source : son cache se lit encore', () => {
    const revoked = {
      ...config,
      accounts: config.accounts.map((a) => ({ ...a, hasToken: false })),
      connected: false,
    };
    expect(hasGoogleSources(revoked)).toBe(true);
    expect(hasGoogleSources({ ...config, accounts: [], connected: false })).toBe(false);
    expect(
      hasGoogleSources({
        ...config,
        accounts: [],
        connected: false,
        feeds: [{ id: 'feed-1', name: 'F', secret: '' }],
      }),
    ).toBe(true);
  });
});
