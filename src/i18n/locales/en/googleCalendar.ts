import type { Messages } from '../../index';

export const googleCalendar: Messages['googleCalendar'] = {
  guide: {
    summary: 'Create your Google client ID (once, about 5 minutes)',
    intro:
      'Inkoi goes through no server: it connects to Google with an ID that belongs to you, created in your own Google Cloud project (free).',
    projectLink: 'Create a project',
    projectAfter: ' in the Google Cloud console (any name, for example “Inkoi”).',
    apiBefore: 'In this project, ',
    apiLink: 'enable the Google Calendar API',
    apiAfter: '.',
    consentLink: 'Configure the consent screen',
    consentMiddle: ': user type “External”, your address as the support address. Then, in ',
    audienceLink: 'Audience',
    audienceAfter: ', add the address of every Google account you will connect to the test users.',
    clientLink: 'Create an OAuth client',
    clientMiddle: ' of type ',
    clientType: 'Desktop app',
    clientAfter: '.',
    copy: 'Copy the client ID and the client secret below.',
    testing:
      'While the app stays “In testing”, only accounts added to the test users can sign in, and Google asks you to sign in again every 7 days. To avoid this, publish it (Audience → “Publish app”): Google will then show “Google hasn’t verified this app” when signing in; it is your own project, so you can continue (“Advanced”). Only read access to calendars is requested.',
  },
  account: {
    title: 'Google accounts',
    connected: '{account} is connected to Google Calendar',
    disconnectTitle: 'Disconnect {account}?',
    disconnectMessage:
      'This account’s access is revoked at Google, and the events of its calendars kept for offline reading are erased. Other accounts and iCal addresses stay.',
    disconnect: 'Disconnect',
    disconnectLabel: 'Disconnect {account}',
    disconnectMessageNoToken:
      'This account is forgotten, and the events of its calendars kept for offline reading are erased. Other accounts and iCal addresses stay.',
    notRevoked:
      'Account forgotten, but Google could not be reached: remove access in your Google account (Security → Third-party apps).',
    notRevokedNoToken:
      'Account forgotten, but its token could not be read from the keychain: access was not revoked. If it still exists, remove it in your Google account (Security → Third-party apps).',
    connectedAccount: 'Connected account',
    readOnly: 'Read-only access to calendars · token kept in the system keychain',
    reconnectTag: 'Reconnect needed',
    reconnectHint:
      'Access removed or expired at Google. Its selected calendars are kept; other accounts keep syncing.',
    unreadableHint:
      'Token unreadable in the system keychain. Restart Inkoi once the keychain is accessible, or reconnect this account. Its selected calendars are kept.',
    reconnect: 'Reconnect',
    reconnectLabel: 'Reconnect {account}',
    reconnectNotice:
      'Google Calendar: {account} needs to be reconnected (Settings → Connectors). Other accounts keep syncing.',
    calendars: 'Calendars of {account}',
    reload: 'Reload the list of calendars',
    reloadLabel: 'Reload the list of calendars of {account}',
    primary: 'primary',
    alsoIn: 'also in {account}',
    add: 'Add an account',
    testUsersBefore:
      'Access denied by Google? If your project is “In testing”, add this account in ',
    testUsersAfter: ' → test users.',
    clientId: 'Client ID',
    clientSecret: 'Client secret',
    secretSaved: 'Saved — leave empty to keep it',
    secretHint:
      'Stored in the system keychain, never in a file. Google requires the client secret even for desktop apps; sign-in is also protected by PKCE.',
    waiting: 'Finish signing in in your browser…',
    saveClientFirst: 'Save the client ID first',
    connect: 'Sign in to Google',
  },
  feeds: {
    title: 'Without an account: secret iCal address',
    hint: 'In Google Calendar: Settings → choose the calendar → “Integrate calendar” → “Secret address in iCal format”. Read-only; the address is kept in the keychain, like a password.',
    removeTitle: 'Remove the calendar {name}?',
    removeMessage: 'Its events disappear from the calendar and reminders.',
    remove: 'Remove',
    removeLabel: 'Remove {name}',
    secretAddress: 'Secret iCal address · calendar.google.com',
    url: 'Secret address in iCal format',
    name: 'Display name',
    namePlaceholder: 'Family calendar',
    add: 'Add an iCal address',
  },
  watch: {
    title: 'Sync',
    background: 'Sync in the background',
    backgroundHint:
      'One request per calendar, only for changes. Paused when offline and when the window is hidden; events stay readable offline.',
    backgroundLabel: 'Sync Google Calendar in the background',
    frequencyLabel: 'Sync frequency',
    reminders: 'Event reminders',
    remindersHint:
      'The “notification” reminders of each event (otherwise the calendar’s), once, while the app is open.',
    remindersLabel: 'Google Calendar event reminders',
    agenda: 'In the Tasks and reminders panel',
    agendaHint: 'Events of today and the next 7 days, next to tasks.',
    agendaLabel: 'Google Calendar events in the Tasks and reminders panel',
    lastSync: 'Last synced {when}',
    notSynced: 'Not synced yet.',
    syncNow: 'Sync now',
  },
  event: {
    until: 'Until {day}',
    allDay: 'All day',
    untilTime: 'Until {time}',
    today: 'today',
    now: 'now',
    inMinutes: { one: 'in {count} minute', other: 'in {count} minutes' },
    at: 'at {time}',
    dayAt: '{day} at {time}',
  },
  buckets: {
    today: 'Today',
    tomorrow: 'Tomorrow',
    week: 'In the next 7 days',
  },
};
