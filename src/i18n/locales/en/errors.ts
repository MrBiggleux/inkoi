import type { Messages } from '../../index';

export const errors: Messages['errors'] = {
  pageNotFound: 'Page not found',
  invalidParent: 'A page cannot be placed inside itself or one of its subpages',
  database: 'Database error',
  databaseUnavailable: 'Database unavailable: restart the application',
  invalidData: 'Unreadable data',
  settingNotAllowed: 'Setting not accessible from the interface: {subject}',
  pathNotAllowed: 'Location not allowed: choose it in the dialog',
  invalidAttachment: 'Attachment not found',
  io: 'Cannot read or write the file',
  invalidInput: 'Invalid parameters',
  aiNotConfigured: 'No AI provider configured',
  aiConfigInvalid: 'Invalid AI configuration',
  aiApi: 'AI service error ({subject})',
  aiRefused: 'The model refused the request',
  aiKeyRejected: 'Key rejected by {subject}: check it in the settings',
  aiKeyMissing: 'No key saved for {subject}',
  aiBusy: '{subject} is overloaded or the rate limit was reached: try again in a moment',
  aiContextExceeded: 'Text too long for the {subject} model: choose a shorter passage',
  aiModelMissing: 'Model “{subject}” not found on the server',
  aiServerUnreachable: 'Server unreachable ({subject}): is it running?',
  copilotMissing: 'GitHub Copilot CLI not found: install it, then try again',
  copilotLogin: 'Could not sign in to GitHub Copilot CLI',
  commandFailed: 'The external program failed',
  connectorNotFound: 'Unknown connector: {subject}',
  connectorDisabled: 'The “{subject}” connector is not enabled',
  connectorActionNotFound: 'Unknown action: {subject}',
  connectorFailed: 'Connector failed',
  connectorNotConfigurable: 'The “{subject}” connector has no settings',
  connectorNoSite:
    'No site configured for this connector ({subject}): add one in Settings → Connectors',
  connectorUnknownSite: 'Unknown site: {subject}',
  connectorSiteNotConfigured:
    'The site {subject} is not configured: add it in Settings → Connectors',
  connectorDuplicateSite: 'Two sites have the same identifier: {subject}',
  connectorInvalidReference: '“{subject}” is neither a key, an identifier nor an address',
  connectorUnrecognizedUrl: 'This address points to neither an issue nor a page: {subject}',
  connectorShortLink:
    'Confluence short links (/x/…) are not recognised: open the page and copy its full address',
  connectorIssueNotFound: 'Issue {subject} not found or not visible to this account',
  connectorPageNotFound: 'Page {subject} not found or not visible to this account',
  connectorAccountRequired:
    'This action requires an account: add your credentials to the site ({subject})',
  connectorUnexpectedResponse: 'Unexpected response from {subject}',
  connectorBlocked:
    'Local or private address refused ({subject}): for a server on your network, turn on “Server on the local network” in the site settings',
  connectorTokenRejected:
    '{subject} rejects the credentials: check the email address and API token (Cloud) or the personal access token (self-hosted)',
  connectorForbidden:
    'Access denied by {subject}; after several failures, Atlassian may require a sign-in in the browser',
  connectorResourceNotFound: 'Not found on {subject}: check the site address',
  connectorRateLimited: '{subject} is limiting requests: try again in a moment',
  connectorApi: '{subject} returned an error',
  invalidUrl: 'Invalid address: {subject}',
  urlNotPublic: 'Local or private address: no preview for this link',
  httpStatus: 'The page responded {subject}',
  network: 'Network error ({subject})',
  timeout: 'Timed out ({subject})',
  syncNotConfigured: 'Sync not configured',
  syncLocked: 'Vault locked: enter the passphrase',
  syncFolderMissing: 'Sync folder not found (network drive disconnected?)',
  syncPassphraseChanged: 'The vault passphrase changed: unlock it again',
  wrongPassphrase: 'Wrong passphrase',
  notAVault: 'This folder does not contain a valid Notylus vault',
  unsupportedVault: 'This vault was created by a newer version of Notylus',
  vaultExists: 'A vault already exists in this folder',
  vaultCorrupt: 'Unreadable vault file (incomplete or modified)',
  notAnArchive: 'This file is not a Notylus archive',
  unsupportedArchive: 'Archive created by a newer version of Notylus: update the application',
  notANotionExport:
    'This file is not a Notion export: in Notion, choose “Export”, format “Markdown & CSV”',
  keyringUnavailable:
    'System keychain unavailable: the key was not saved (unlock it, or install GNOME Keyring or KWallet on Linux)',
  interrupted: 'Dialog interrupted',
  cancelled: 'Operation cancelled: nothing was written',
  internal: 'Internal error',
  unavailableInBrowser: 'Only available in the application',
  unknown: 'Unexpected error ({subject})',
  withDetail: '{message}: {detail}',
};

export const errorsBare: Messages['errorsBare'] = {
  aiModelMissing: 'No model chosen for the server',
  network: 'Network error',
  timeout: 'Timed out',
  connectorBlocked:
    'Local or private address refused: for a server on your network, turn on “Server on the local network” in the site settings',
  connectorTokenRejected:
    'Credentials rejected: check the email address and API token (Cloud) or the personal access token (self-hosted)',
  connectorRateLimited: 'The service is limiting requests: try again in a moment',
  connectorApi: 'The service returned an error',
};
