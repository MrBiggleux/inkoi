import type { Messages } from '../../index';

export const notices: Messages['notices'] = {
  open: 'Open',
  reminder: 'Reminder: {title}',
  tasks: 'Tasks',
  atTime: ' at {time}',
  due: {
    today: 'due today',
    tomorrow: 'due tomorrow',
    overdue: 'overdue',
    on: 'due {date}',
  },
  keychain: {
    unread:
      'System keychain denied or locked at startup: connectors, AI or sync start without some of their secrets, and no secret that could not be read will be erased. Restart Inkoi and allow access when the system asks.',
    quarantine:
      'Inkoi’s secrets item in the keychain was unreadable: it was copied as is under “{name}” (Keychain Access, service “Inkoi”), and Inkoi started again without the secrets it held. Enter your tokens and keys again; keep the copy until everything works again, then delete it: it may hold your tokens and the sync vault key.',
  },
  tray: {
    quickNote: 'Quick note',
    open: 'Open Inkoi',
    quit: 'Quit Inkoi',
    tooltip: 'Inkoi: reminders on',
  },
  jira: {
    due: 'Jira due date: {title}',
    assigned: 'Jira issue assigned: {key}',
    assignedMany: {
      one: '{count} Jira issue is assigned to you',
      other: '{count} Jira issues are assigned to you',
    },
    reminders: {
      sameDay: 'On the day at 9 am',
      dayBefore: 'The day before at 9 am',
      none: 'No reminder',
    },
  },
  confluence: {
    followTitle: 'Also watch in Confluence?',
    followMessage:
      'Inkoi will add you to the watchers of “{title}” on {site}: the page will be followed in Inkoi and in Confluence, which will also send its own notifications.',
    followConfirm: 'Watch in Confluence',
    unfollowTitle: 'Also stop watching in Confluence?',
    unfollowMessage: 'Inkoi added your watch on “{title}” in Confluence. Remove it there too?',
    unfollowConfirm: 'Also remove in Confluence',
    unfollowLocal: 'Only in Inkoi',
    changed: 'Confluence page updated: {title}',
    changedMany: {
      one: '{count} followed Confluence page was updated',
      other: '{count} followed Confluence pages were updated',
    },
    by: 'by {author}',
    version: 'version {version}',
  },
  staleEdit: {
    copyTitle: '{title} (local changes)',
    message:
      '“{title}” changed on another device while you were typing: your latest changes are in a copy.',
    openCopy: 'Open the copy',
  },
  syncFailed: 'Sync failed: {error}.',
  importFolder: 'Imported data — {date}',
  orphanFiles: 'Files without a page',
};
