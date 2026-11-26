import type { Messages } from '../../index';

export const craft: Messages['craft'] = {
  settings: {
    guideCreate:
      'In Craft, open the “Imagine” tab and create an API connection for the space, or the documents, to import.',
    guideCopy: 'Copy the API URL that Craft shows and paste it below.',
    guideToken:
      'If the connection is protected by a token, paste it too. URL and token stay in the system keychain.',
    link: 'API URL',
    replaceLink: 'Replace the API URL',
    linkSaved: 'URL saved (hidden)',
    token: 'Token (optional)',
    replaceToken: 'Replace the token',
    tokenSaved: 'Token saved (hidden)',
    optional: 'Only if the connection requires one',
    save: 'Save and test',
    savedHint:
      'Connection saved in the system keychain. Inkoi only reads: nothing is changed in Craft.',
    choose: 'Choose the documents to import',
    test: 'Test the connection',
    testOk: {
      one: 'Connected to Craft: {count} document',
      other: 'Connected to Craft: {count} documents',
    },
    removeToken: 'Remove the token',
    forgetConnection: 'Forget the connection',
    forgetTitle: 'Forget the Craft connection?',
    forgetMessage:
      'The API URL and the token are removed from the keychain. Pages already imported stay in Inkoi.',
    forget: 'Forget',
  },
  import: {
    title: 'Import from Craft',
    reportTitle: 'Import from Craft',
    loading: 'Reading the documents of the space…',
    chooseHint:
      'Check the documents to import: their sub-pages follow. A document already imported is not rewritten.',
    filter: 'Filter documents',
    listLabel: 'Documents of the Craft space',
    empty: 'No document in this connection.',
    untitled: 'Untitled',
    alreadyImported: 'Already imported',
    selected: { one: '{count} document chosen', other: '{count} documents chosen' },
    import: 'Import',
    cancel: 'Stop',
    cancelling: 'Stopping…',
    preparing: 'Converting and writing pages…',
    progress: 'Document {done} of {total}: {title}',
    rateHint:
      'Craft limits the number of requests: about one document every 0.65 second. If stopped, the import writes nothing.',
  },
};
