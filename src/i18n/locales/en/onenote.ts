import type { Messages } from '../../index';

export const onenote: Messages['onenote'] = {
  settings: {
    guideRegister:
      'Register an application in Microsoft Entra (Azure portal › App registrations › New registration), for accounts in any directory and personal Microsoft accounts.',
    guideRedirect:
      '“Mobile and desktop applications” platform, redirect URI http://localhost (Inkoi answers on 127.0.0.1, free port).',
    guidePermissions:
      'Delegated Microsoft Graph API permissions: Notes.Read and User.Read, read-only. No client secret is needed.',
    guideCopy: 'Copy its “Application (client) ID” below.',
    openPortal: 'Open the portal',
    clientId: 'Application (client) ID',
    save: 'Save',
    saved: 'Identifier saved.',
    connect: 'Sign in with Microsoft',
    connecting: 'Signing in, in the browser…',
    cancel: 'Cancel',
    connected: 'Microsoft account connected.',
    connectedAs: 'Connected: {account}',
    connectedAccount: 'Microsoft account',
    disconnect: 'Sign out',
    disconnectTitle: 'Sign out of OneNote?',
    disconnectMessage:
      'Inkoi forgets the account (the token leaves the keychain). Pages already imported stay. To also remove the access at Microsoft: Microsoft account › Privacy › Apps and services.',
    choose: 'Choose sections to import',
  },
  import: {
    title: 'Import from OneNote',
    loading: 'Reading your notebooks…',
    chooseHint:
      'Check the sections to import. A notebook or a section group checks all its sections. A page already imported is left as it is.',
    treeLabel: 'OneNote notebooks',
    empty: 'No notebook found in this account.',
    selected: { one: '{count} section selected', other: '{count} sections selected' },
    import: 'Import',
    cancel: 'Stop',
    cancelling: 'Stopping…',
    preparing: 'Preparing…',
    progress: '{done}, {pending} waiting — {title}',
    pagesRead: { one: '{count} page read', other: '{count} pages read' },
    rateHint:
      'Microsoft limits the rate: a large notebook takes a few minutes. Images and attachments are downloaded along the way. Nothing is written before the end.',
    untitled: 'Untitled',
    expand: 'Expand',
    collapse: 'Collapse',
    notebook: 'Notebook',
    sectionGroup: 'Section group',
    section: 'Section',
  },
  folderTitle: 'Imported from OneNote — {date}',
};
