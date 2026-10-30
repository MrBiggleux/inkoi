import { describe, expect, it } from 'vitest';
import {
  isGoogleClientId,
  isGoogleFeedUrl,
  sourcesKey,
  type GoogleCalendarConfig,
} from './googleCalendar';

const config: GoogleCalendarConfig = {
  client: { id: '1-a.apps.googleusercontent.com', secret: '' },
  account: { email: 'moi@gmail.com', hasToken: true },
  calendars: [
    { id: 'moi@gmail.com', name: 'Moi', color: null, selected: true, primary: true },
    { id: 'autre', name: 'Autre', color: null, selected: false, primary: false },
  ],
  feeds: [],
  connected: true,
};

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
    const checked = {
      ...config,
      calendars: config.calendars.map((c) => ({ ...c, selected: true })),
    };
    expect(sourcesKey(checked)).not.toBe(sourcesKey(config));
    expect(sourcesKey({ ...config })).toBe(sourcesKey(config));
    const withFeed = { ...config, feeds: [{ id: 'feed-1', name: 'F', secret: '' }] };
    expect(sourcesKey(withFeed)).not.toBe(sourcesKey(config));
  });
});
