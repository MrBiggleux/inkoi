import type { Messages } from '../../index';

export const sync: Messages['sync'] = {
  title: 'Sync',
  unavailable:
    'Sync between devices goes through a folder on your computer (OneDrive, Google Drive, NAS…): it is available in the desktop app.',
  secret: {
    show: 'Show',
    hide: 'Hide',
  },
  strength: {
    tooShortMin: 'Too short (at least {min} characters)',
    tooShort: 'Too short',
    fair: 'Fair',
    good: 'Good',
    veryGood: 'Very good',
    excellent: 'Excellent',
  },
  setup: {
    title: 'Sync your devices',
    intro:
      'Inkoi stores your pages in a folder you already sync. Everything is encrypted on this device before being written there: the storage service only sees unreadable files.',
    oneDriveAlt: 'or Google Drive for desktop',
    nasAlt: 'network share, Synology Drive, Syncthing…',
    folderStep: '1. Folder',
    existingVault: 'Existing vault: enter its passphrase',
    newVault: 'A new vault will be created here',
    noVaultYet: 'No vault here yet',
    change: 'Change',
    folderHint:
      'On the first device, choose your OneDrive folder for example: a “Inkoi” subfolder will be created in it. On the next ones, choose the same folder.',
    chooseFolder: 'Choose a folder…',
    passphraseStep: '2. Vault passphrase',
    joinStep: '2. Join the vault',
    passphraseHint:
      'A phrase of several words is both strong and easy to remember (“attic lemon bicycle storm”).',
    passphraseMin: 'Passphrase (at least {min} characters)',
    confirmation: 'Confirmation',
    mismatch: 'The two entries do not match.',
    warning:
      'Write it down somewhere safe. It is never stored in the folder: without it, nobody (not even you) can read the vault again.',
    localPages: 'Pages on this device',
    merge: 'Merge',
    mergeHint: 'The pages on this device are added to those in the vault.',
    replace: 'Take over the vault',
    replaceHint:
      'This device takes the vault’s pages and spaces; its own are not sent to it. Ideal to start from another computer’s copy.',
    replaceSafety:
      'Before joining, Inkoi saves a copy of this device’s database (in the “backups” folder of the app data). Its pages then go to the trash, where they can be restored; its spaces give way to those of the vault.',
    emptyVault:
      'No device has published any page in this vault yet: make sure the folder copy is complete before taking over the vault.',
    modeLabel: 'This folder',
    modeCreate: 'Create a vault',
    modeCreateHint: 'First device: your pages become the reference for the next ones.',
    modeJoin: 'Join a vault',
    modeJoinHint: 'Another device has already created the vault in this folder.',
    notYet:
      'No vault here yet. Check that you chose the same folder as on the other device, or wait for your sync tool (QSync, OneDrive…) to finish copying the “Inkoi” folder. No second vault is created.',
    recheck: 'Check again',
    preparing: 'Preparing the key…',
    create: 'Create the vault and sync',
    join: 'Join and sync',
  },
  /** Conflicted copies left in the vault by the sync tool (#171). */
  foreign: {
    title: {
      one: '{count} file that does not belong to the vault',
      other: '{count} files that do not belong to the vault',
    },
    hint: 'Probably conflicted copies created by your sync tool (QSync, OneDrive, Syncthing…). Inkoi ignores them and loses nothing; you can delete them. If they come back, check the tool’s settings (a single synced folder, no manual copies).',
    more: { one: 'and {count} more', other: 'and {count} more' },
    recheck: 'Check the folder',
  },
  passphrase: 'Passphrase',
  deviceName: 'Name of this device',
  deviceNameHint: 'Shown on your other devices.',
  remember: 'Remember the key on this device',
  rememberHint: 'In the system keychain: no passphrase to retype at startup.',
  rememberHintShort: 'In the system keychain.',
  rememberSwitch: 'Remember the key',
  unlock: {
    hint: 'Enter the passphrase to resume syncing.',
    action: 'Unlock',
  },
  phase: {
    unavailable: 'Unavailable',
    off: 'Off',
    locked: 'Vault locked',
    idle: 'Up to date',
    syncing: 'Syncing…',
    error: 'Sync failed',
  },
  lastSync: 'Last synced {when}',
  firstPending: 'First sync pending',
  syncNow: 'Sync now',
  stats: {
    sent: { one: 'sent', other: 'sent' },
    received: { one: 'received', other: 'received' },
    attachments: { one: 'attachment', other: 'attachments' },
    conflicts: { one: 'conflict', other: 'conflicts' },
    newer: {
      one: 'item written by a newer version of Inkoi: update Inkoi to receive it',
      other: 'items written by a newer version of Inkoi: update Inkoi to receive them',
    },
    unremoved: {
      one: 'removed attachment whose vault copy could not be deleted: trying again on the next sync',
      other:
        'removed attachments whose vault copy could not be deleted: trying again on the next sync',
    },
  },
  devices: 'Linked devices',
  thisDevice: 'this device',
  settings: 'Settings',
  auto: 'Automatic sync',
  autoHint: 'At startup, every minute and shortly after your changes.',
  vault: 'Vault',
  encryption:
    'End-to-end encrypted: XChaCha20-Poly1305, with a key derived from your passphrase by Argon2id.',
  conflictHint:
    'A document changed on two devices combines both edits, block by block. Other pages keep their most recent version; the other one is kept in a copy named “(version en conflit)”.',
  disconnect: 'Disconnect this device',
  disconnectConfirm: 'Confirm disconnection',
  disconnectHint:
    'The pages stay on this device and in the folder; the key is removed from the keychain.',
  indicator: {
    syncing: 'Syncing…',
    locked: 'Vault locked: click to unlock it',
    error: 'Sync failed: {error}',
    synced: 'Synced {when}',
  },
  toast: {
    untitled: 'Untitled',
    conflictCopy:
      '“{title}” was changed on two devices: the most recent version is kept, the other one is in a copy.',
    conflict: '“{title}” was changed on two devices: the most recent version is kept.',
    viewCopy: 'View the copy',
    sent: { one: '{count} page sent', other: '{count} pages sent' },
    received: { one: '{count} page received', other: '{count} pages received' },
    deleted: { one: '{count} page deleted', other: '{count} pages deleted' },
    done: 'Synced: {parts}.',
    upToDate: 'Already up to date.',
    migrated:
      'Vault updated: documents edited on several devices are now merged block by block. Update Inkoi on your other devices to keep syncing them.',
  },
};
