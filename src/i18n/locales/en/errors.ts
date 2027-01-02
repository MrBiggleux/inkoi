import type { Messages } from '../../index';

export const errors: Messages['errors'] = {
  pageNotFound: 'Page not found',
  invalidParent: 'A page cannot be placed inside itself or one of its subpages',
  database: 'Database error',
  databaseUnavailable: 'Database unavailable: restart the application',
  invalidData: 'Unreadable data',
  pageExists: 'This page already exists: it came back in the meantime (sync or import)',
  corruptContent: 'Unreadable page content, set aside without being changed',
  readOnlyContent: 'Page created or edited by a newer version of Inkoi: update Inkoi to edit it',
  awaitingJournal:
    'Page received from another device before its latest changes: you can edit it as soon as they arrive. Nothing was written',
  notAwaitingJournal:
    'This page is no longer waiting for its latest changes: it can already be edited. Nothing was copied',
  unknownKind: 'Page type unknown to this version of Inkoi',
  invalidContent: 'Content rejected: it does not match the page type',
  whiteboardOutOfBounds: 'This item would be outside the limits of the board: nothing was saved',
  docUpdateIncomplete:
    'Change not saved: an earlier write to this page is missing. Nothing is lost, the change is kept to be saved',
  rowImageChanged: 'The cover or the image changed in the meantime: nothing was moved',
  rowImageLost: 'This move would have lost an image: nothing was changed',
  imageNotAttachable:
    'This embedded image cannot be turned into an attachment (unreadable, or a format not every device displays): nothing was moved',
  coverNotShown:
    'This image format is not shown as the cover of a journal entry: nothing was moved',
  journalLocked: 'The journal is locked: unlock it to read or edit this entry',
  journalWrongPassphrase: 'Wrong journal passphrase',
  journalWrongRecovery: 'Wrong recovery key: check the 24 words and their order',
  journalAlreadyEnabled: 'The journal lock is already on',
  journalNotEnabled: 'The journal lock is not on',
  journalCorrupt: 'Unreadable journal: nothing was changed',
  settingNotAllowed: 'Setting not accessible from the interface: {subject}',
  databaseBusy:
    'The database is busy with a sync, an import or lightening pages: try again once it is done. Nothing was changed',
  diskSpace: 'Not enough free space on the disk: nothing was changed',
  databaseDamaged:
    'The database integrity check found a problem: nothing was changed. Export your data (Settings › Data) before anything else',
  compactedDamaged:
    'The database was compacted, but its check then found a problem. Export your data (Settings › Data) before anything else',
  spaceNotFound: 'Space not found',
  spaceNotEmpty: 'This space still contains pages: move or delete them first',
  lastSpace: 'The last space cannot be deleted',
  versionNotFound: 'Version not found: it may have been deleted',
  versionCorrupt: 'Unreadable version: nothing was changed',
  versionKindChanged: 'This page has changed type since this version: restore it as a copy',
  versionSealed: 'A version of a journal entry cannot be copied out of the journal',
  pathNotAllowed: 'Location not allowed: choose it in the dialog',
  invalidAttachment: 'Attachment not found',
  io: 'Cannot read or write the file',
  invalidInput: 'Invalid parameters',
  aiNotConfigured: 'No AI provider configured',
  aiToolUnknown: 'Unknown tool or disabled connector: {subject}',
  aiToolNotConfirmed: 'Write blocked, without your confirmation: {subject}',
  aiDisabled: 'AI assistance is disabled on this computer by the administrator ({subject})',
  aiConfigInvalid: 'Invalid AI configuration',
  aiApi: 'AI service error ({subject})',
  aiRefused: 'The model refused the request',
  aiKeyRejected: 'Key rejected by {subject}: check it in the settings',
  aiKeyMissing: 'No key saved for {subject}',
  aiBusy: '{subject} is overloaded or the rate limit was reached: try again in a moment',
  aiContextExceeded: 'Text too long for the {subject} model: choose a shorter passage',
  aiModelMissing: 'Model “{subject}” not found on the server',
  aiServerUnreachable: 'Server unreachable ({subject}): is it running?',
  aiBlocked:
    'Local or private address refused for an online service ({subject}): for a server on your network, choose “Local model” or “OpenAI compatible”',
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
  connectorPullRequestNotFound: 'Pull request {subject} not found or not visible to this account',
  connectorMissingScope:
    'The token lacks the required scope ({subject}): create a new one with this scope',
  connectorTooLarge: '{subject} is larger than allowed',
  connectorSsoRequired:
    'Organization protected by SAML ({subject}): authorize the token for this organization on GitHub',
  connectorOwnPullRequest: 'You cannot approve or request changes on your own pull request',
  connectorDeviceCodeExpired: 'The sign-in code expired: start signing in again',
  connectorAuthorizationDenied: 'Sign-in denied on the GitHub page',
  connectorDeviceFlowDisabled:
    'Sign-in by code is disabled for this OAuth app ({subject}): enable “Device Flow” in its settings on GitHub',
  invalidUrl: 'Invalid address: {subject}',
  urlNotPublic: 'Local or private address: no preview for this link',
  httpStatus: 'The page responded {subject}',
  network: 'Network error ({subject})',
  timeout: 'Timed out ({subject})',
  syncNotConfigured: 'Sync not configured',
  syncLocked: 'Vault locked: enter the passphrase',
  syncFolderMissing:
    'Vault not found in the sync folder: drive disconnected, or vault moved from another device?',
  syncPassphraseChanged: 'The vault passphrase changed: unlock it again',
  syncVaultNotFound:
    'No vault in this folder: check the chosen folder or wait for your sync tool to finish copying it',
  wrongPassphrase: 'Wrong passphrase',
  notAVault: 'This folder does not contain a valid Inkoi vault',
  unsupportedVault: 'This vault uses a newer format: update Inkoi to sync it',
  vaultExists: 'A vault already exists in this folder',
  vaultCorrupt: 'Unreadable vault file (incomplete or modified)',
  syncBusy: 'A sync is running: try again once it has finished. Nothing was changed',
  vaultDifferent: 'This folder contains another vault: nothing was changed',
  syncDestinationNotEmpty: 'This folder already contains other files: choose an empty folder',
  syncSameFolder: 'This folder is already the vault folder: choose another one',
  vaultCopyMismatch:
    'The copy read back differs from the original vault: it was removed, nothing else changed',
  syncFolderAhead:
    'The old folder contains files the new one does not have, or not readable ({subject}): another device may still be writing there, or a file is missing. Link your other devices to the new folder first and let them sync; nothing was deleted. If you are sure nothing will be lost, choose “Keep it” and delete the folder by hand',
  syncNotDownloaded:
    'The vault is not fully on this device yet (files not downloaded yet: {subject}): it was not copied, nothing changed. Ask your sync tool to download the whole vault folder, then try again',
  syncFolderNotDownloaded:
    'Some vault files are not on this device yet, in the old folder or in the new one (files not downloaded yet: {subject}): the old folder was not deleted, nothing changed. Ask your sync tool to download both folders in full, then try again',
  vaultSymlink:
    'The vault contains a symbolic link ({subject}): Inkoi does not follow it, the copy would be incomplete. Replace it with the folder or file it points to; nothing was changed',
  syncOldFolderMissing:
    'Old folder not found (drive unplugged, or folder already deleted): nothing was deleted. Plug the drive back in, or choose “Keep it” to stop offering it',
  updateFailed: 'Update failed',
  updateChecksum: 'Damaged update file ({subject}): its checksum does not match, it was deleted',
  updateSignature: 'Update refused: its signature is missing or invalid. Nothing was installed',
  notAnArchive: 'This file is not a Inkoi archive',
  unsupportedArchive: 'Archive created by a newer version of Inkoi: update the application',
  notANotionExport:
    'This file is not a Notion export: in Notion, choose “Export”, format “Markdown & CSV”',
  transcribeModelMissing: 'Transcription model missing: download it first',
  transcribeModelCorrupt:
    'Transcription model incomplete or altered: it was deleted, download it again',
  transcribeFailed: 'Transcription failed',
  aiTranscribeUnsupported: '{subject} does not transcribe sounds',
  audioTooLarge: 'Sound too large to send (25 MB at most): transcribe it on this device',
  commandBlocksDisabled:
    'Command blocks are turned off: turn them on in Settings › General › Command blocks',
  webImportDisabled:
    'Reading web pages to import a recipe is not allowed: turn it on in the import window',
  noWebRecipe: 'This page does not publish a structured recipe: nothing was imported',
  notAnImage: 'The downloaded file is not an image',
  downloadTooLarge: 'Downloaded file too large',
  commandNoFolder: 'First choose the working folder of this block',
  notACraftExport:
    'This file is not a Craft export: in Craft, export a folder or a document as Markdown',
  notAGoodnotesBackup:
    'This file is not a Goodnotes backup: in Goodnotes, Settings › Backup, export a backup (a ZIP file)',
  goodnotesUnreadable: 'Unreadable Goodnotes backup ({subject}): nothing was imported',
  goodnotesImportRunning: 'A Goodnotes import is already running: wait for it to finish',
  noNotesToImport:
    'No notes to import: choose Markdown (.md) or text (.txt) files, or an Obsidian vault folder',
  keyringUnavailable:
    'System keychain denied, locked or unavailable since Inkoi started: nothing was saved or erased. Restart Inkoi and allow access when the system asks; on Linux, install GNOME Keyring or KWallet',
  keyringStaleItem:
    'An old keychain item will not erase ({subject}): nothing was saved. Delete it by hand (Keychain Access on macOS: look for the service, then the account shown), then try again.',
  notADocx: 'This file is not a Word document (.docx): save it as .docx in Word',
  bookCompose: 'The book could not be typeset (an Inkoi defect, please report it)',
  bookFiguresChanged: 'A whiteboard or diagram of the book has just changed: try again',
  interrupted: 'Dialog interrupted',
  cancelled: 'Operation cancelled: nothing was written',
  internal: 'Internal error',
  unavailableInBrowser: 'Only available in the application',
  unknown: 'Unexpected error ({subject})',
  withDetail: '{message}: {detail}',
};

export const errorsBare: Messages['errorsBare'] = {
  aiDisabled: 'AI assistance is disabled on this computer by the administrator',
  aiApi: 'AI service error',
  aiBlocked:
    'Local or private address refused for an online service: for a server on your network, choose “Local model” or “OpenAI compatible”',
  connectorMissingScope:
    'The token lacks the required scope: create a new one with the requested scope',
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
