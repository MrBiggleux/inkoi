import type { Messages } from '../../index';

export const sync: Messages['sync'] = {
  title: 'Sync',
  demo: 'Demo: sync is simulated, no folder is read or written.',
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
    folderStep: '1. Vault and folder',
    existingVault: 'Vault found here: enter its passphrase to join it',
    newVault: 'A new vault will be created here',
    noVaultYet: 'No vault here yet',
    change: 'Change',
    folderCreate: 'Your OneDrive folder for example: an “Inkoi” subfolder will be created in it.',
    folderJoin: 'The same folder as on your other device.',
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
    modeLabel: 'Create or join a vault',
    modeCreate: 'Create a vault',
    modeCreateHint: 'First device: your pages become the reference for the next ones.',
    modeJoin: 'Join a vault',
    modeJoinHint: 'Another device has already created the vault: this one is linked to it.',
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
    unhealed: {
      one: 'document whose journal from this device could not be repaired: trying again on the next sync',
      other:
        'documents whose journal from this device could not be repaired: trying again on the next sync',
    },
    unreadable: {
      one: 'unreadable file: read again on the next sync',
      other: 'unreadable files: read again on the next sync',
    },
    notDownloaded: {
      one: 'vault file not on this device yet',
      other: 'vault files not on this device yet',
    },
  },
  notDownloaded: {
    title: 'The vault is not entirely on this device yet',
    hint: 'Your sync tool created these files at their size without downloading their content. Nothing is lost: Inkoi will read them as soon as they arrive. Set the tool to keep the vault folder entirely on this device (always keep, no “on-demand” files).',
  },
  devices: 'Linked devices',
  thisDevice: 'this device',
  unreadDevice: {
    name: 'Device {id}',
    state: 'not read yet',
    hint: 'Present in the vault; its device file cannot be read on this device yet.',
  },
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
  /** “Vault” section: when each `relocate` button is useful, and disconnection. */
  actions: {
    change: 'The vault is already elsewhere',
    changeHint: 'Links this device to the folder where the vault now is.',
    move: 'Take the vault elsewhere',
    moveHint: 'Copies it to another folder, then links this device to it.',
    copy: 'Keep a copy',
    copyHint: 'On a USB stick, a drive… The sync folder does not change.',
    leave: 'Join another vault, or stop',
    leaveHint: 'To join another one, disconnect this device first, then choose “Join a vault”.',
  },
  /** Move or copy the vault (M2.5, `RelocateVault.tsx`). */
  relocate: {
    move: 'Move the vault…',
    copy: 'Copy the vault…',
    change: 'Change folder…',
    moveTitle: 'Move the vault',
    copyTitle: 'Copy the vault',
    changeTitle: 'Change folder',
    moveIntro:
      'The vault is copied to the chosen folder, the copy is checked, then this device is linked to it: same vault, same passphrase, nothing is sent again. If the folder already contains this vault, it is completed from the current folder, then the device is linked to it. The old folder stays in place.',
    copyIntro:
      'A checked copy of the vault, on a USB stick, an external drive or a network share. The sync folder does not change.',
    copyContains:
      'The copy is encrypted like the vault: it can be read with the passphrase, on any computer, with “Join a vault” then “Take over the vault”. It contains neither the settings specific to this device nor the unnamed versions of pages: for a complete archive, use “Export all my data” (Settings › Data).',
    changeIntro:
      'The vault has moved: choose the folder where it now is. This device is linked to it under the same name; it only sends again what this folder lacks.',
    noFolder: 'No folder chosen',
    choose: 'Choose the folder…',
    chooseAnother: 'Change',
    state: {
      free: 'Free folder: the vault will be copied here',
      sameVault:
        'This folder already contains this vault: this device will be linked to it, and will send again whatever it lacks',
      sameVaultComplete:
        'This folder already contains this vault: it will be completed from the current folder, then this device will be linked to it',
      sameVaultCopy:
        'This folder already contains a copy of this vault: choose another one, or remove it first',
      otherVault: 'This folder contains another vault: choose another one',
      otherVaultJoin:
        'This folder contains another vault. To join it, disconnect this device first, then choose “Join a vault”',
      occupied: 'This folder already contains other files: choose an empty folder',
      current: 'This is already the vault folder',
      notHere:
        'This vault is not in this folder. To take it there, use “Move the vault…”; if your sync tool is copying it there, wait for it to finish',
      notYet:
        'No vault here for now: check the folder, or wait for your sync tool to finish copying it',
    },
    recheck: 'Check again',
    passphraseHint: 'The vault is locked on this device: enter its passphrase.',
    startMove: 'Copy and link this device',
    startRelink: 'Link this device',
    startCopy: 'Copy the vault',
    preparing: 'Preparing…',
    progress: '{done} of {total} files ({size})',
    progressLabel: 'Copy progress',
    verifying: 'Checking the copy…',
    cancel: 'Cancel',
    cancelling: 'Cancelling…',
    doneMove: {
      one: 'Vault moved: {count} file copied and checked ({size}). This device now syncs in the new folder.',
      other:
        'Vault moved: {count} files copied and checked ({size}). This device now syncs in the new folder.',
    },
    doneCopy: {
      one: 'Checked copy: {count} file ({size}).',
      other: 'Checked copy: {count} files ({size}).',
    },
    doneRelink: 'This device now syncs in this folder.',
    carried: {
      one: '{count} file this folder did not have, or had in an older version, was added from the previous folder and checked ({size}).',
      other:
        '{count} files this folder did not have, or had in an older version, were added from the previous folder and checked ({size}).',
    },
    sourceMissing: 'The old folder is no longer reachable: nothing could be taken from it.',
    unreadable: {
      one: '{count} file of the old folder could not be read: it was left aside.',
      other: '{count} files of the old folder could not be read: they were left aside.',
    },
    notDownloaded: {
      one: '{count} vault file is not on this device yet: Inkoi neither copied nor replaced it, and will read it as soon as it arrives.',
      other:
        '{count} vault files are not on this device yet: Inkoi neither copied nor replaced them, and will read them as soon as they arrive.',
    },
    pendingPages: {
      one: '{count} page is waiting for a version this folder has not finished receiving: it will only be sent again, if needed, once that version has arrived.',
      other:
        '{count} pages are waiting for a version this folder has not finished receiving: they will only be sent again, if needed, once those versions have arrived.',
    },
    refreshFailed:
      'Pages changed in the old folder could not be reloaded on screen ({error}): reopen them to see their latest version.',
    journalDamaged: {
      one: '{count} log file of the new folder is damaged: Inkoi does not replace it. What this device knows of it will be sent there again at the next sync.',
      other:
        '{count} log files of the new folder are damaged: Inkoi does not replace them. What this device knows of them will be sent there again at the next sync.',
    },
    journalGaps: {
      one: '{count} log of the old folder stops at a missing file: what follows could not be read, and the old folder cannot be deleted until that file comes back.',
      other:
        '{count} logs of the old folder stop at a missing file: what follows could not be read, and the old folder cannot be deleted until those files come back.',
    },
    journalNewer: {
      one: '{count} log of the old folder contains changes from a newer version of Inkoi: they could not be read. Update Inkoi.',
      other:
        '{count} logs of the old folder contain changes from a newer version of Inkoi: they could not be read. Update Inkoi.',
    },
    republish: {
      one: 'This folder does not have everything this device had published: {count} page or document will be sent again at the next sync.',
      other:
        'This folder does not have everything this device had published: {count} pages or documents will be sent again at the next sync.',
    },
    nothingToSend:
      'This folder already has everything this device had published: nothing to send again.',
    otherDevices:
      'On your other devices, open Settings › Sync, then “Change folder…”, and choose the new folder: they are linked to it under the same name.',
  },
  /** The vault is no longer in the sync folder (moved from another device). */
  moved: {
    title: 'The vault is no longer in this folder',
    hint: 'If the drive is disconnected, plug it back in. If the vault was moved from another device, link this one to the new folder, without creating a new vault.',
  },
  /** Old vault folder, left in place after a move. */
  oldFolder: {
    title: 'The old vault folder was left in place',
    hint: 'Keep it until your other devices have changed folder. Inkoi only deletes it if it contains nothing more than the new one.',
    remove: 'Delete the old folder',
    keep: 'Keep it',
    confirmTitle: 'Delete the old vault folder?',
    confirmMessage:
      'The vault files will be permanently deleted from “{folder}”. The vault stays intact in its new folder.',
    removed: 'Old vault folder deleted.',
    removedRepaired: {
      one: 'Old vault folder deleted. {count} damaged attachment of the new folder was repaired first.',
      other:
        'Old vault folder deleted. {count} damaged attachments of the new folder were repaired first.',
    },
  },
  indicator: {
    syncing: 'Syncing…',
    locked: 'Vault locked: click to unlock it',
    error: 'Sync failed: {error}',
    synced: 'Synced {when}',
    notDownloaded: {
      one: 'Synced {when}; {count} vault file is not on this device yet',
      other: 'Synced {when}; {count} vault files are not on this device yet',
    },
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
    repaired: {
      one: '{count} page repaired: changes the editor no longer showed are back. A version from before the repair is kept.',
      other:
        '{count} pages repaired: changes the editor no longer showed are back. A version from before each repair is kept.',
    },
    leftAside: {
      one: '{count} page could not be repaired safely: it is left as it was.',
      other: '{count} pages could not be repaired safely: they are left as they were.',
    },
  },
};
