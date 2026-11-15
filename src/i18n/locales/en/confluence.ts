import type { Messages } from '../../index';

export const confluence: Messages['confluence'] = {
  settings: {
    cloudHint: 'The same token as for Jira Cloud',
    publicHint: 'Public spaces only',
    bearerHint: 'Recommended (Confluence 7.9 and later)',
    addressPlaceholder: 'https://team.atlassian.net or https://wiki.company.com',
    cloud: 'Confluence Cloud',
    serverHint: 'Confluence Server or Data Center at your company',
    borrowedFrom: 'Taken from the Jira site “{name}”',
    borrow: 'Reuse the Jira site’s token',
    borrowHint:
      'Reuse the token of the Jira site “{name}”: same address, same Atlassian account. It moves from one keychain entry to the other without being shown.',
    anonymousHint:
      'Anonymous access: only public spaces are visible, without starred or watched pages.',
    cloudTokenHint:
      'The Atlassian API token works for both Jira and Confluence; it stays in the system keychain.',
    bearerTokenHint: 'In Confluence: avatar → Settings → Personal access tokens.',
    passwordHint: 'Prefer a personal access token if your Confluence version supports it.',
    namePlaceholder: 'Team wiki',
    connectedAs: 'Signed in as {user}',
    anonymous: 'Anonymous access',
    removeMessage: 'Pages already inserted stay displayed.',
    addSite: 'Add a Confluence site',
    fromJiraTitle: 'Same address as the Jira site: {url}',
    fromJira: 'Reuse “{name}” from Jira',
  },
  watch: {
    title: 'Watched pages',
    listLabel: 'Watched Confluence pages',
    version: ' · version {version}',
    remote: 'also watched in Confluence',
    openPage: 'Open {title} in Confluence',
    unfollow: 'Stop following',
    empty:
      'No followed page: choose “Follow this page” in the menu of a Confluence card or list (right-click or Menu key).',
    poll: 'Check followed pages in the background',
    pollHint:
      'A single request for all the followed pages of a site. Paused when offline and when the window is hidden.',
    frequencyLabel: 'How often to check followed pages',
    notify: 'Notify changes',
    notifyHint:
      'System notification when someone else edits a followed page; your own edits are ignored.',
  },
  follow: {
    follow: 'Follow this page',
    followed: 'You are following “{title}”',
    followRemote: 'Also watch in Confluence…',
    followedRemote: 'You are following “{title}” in Notylus and Confluence',
  },
  unavailable: {
    desktopOnly: 'Confluence pages are shown in the desktop and mobile app.',
    page: 'this page',
    list: 'this list',
  },
  page: {
    fallbackTitle: 'Confluence page',
    openInConfluence: 'Open in Confluence',
    copyAddress: 'Copy address',
    openLabel: '{title} — open in Confluence',
    blogpost: 'Blog post',
    page: 'Page',
    modifiedBy: ' edited by {author}',
    version: ' · version {version}',
    followed: 'Following',
    refresh: 'Refresh',
    reload: 'Reload',
    delete: 'Delete',
    unknownError: 'unknown error',
  },
  list: {
    favourites: 'Starred Confluence pages',
    watched: 'Watched Confluence pages',
    pages: { one: '{count} page', other: '{count} pages' },
    pagesTruncated: { one: '{count}+ page', other: '{count}+ pages' },
    favouritesTab: 'Starred',
    watchedTab: 'Watched',
    site: 'Confluence site',
    noFavourites: 'No starred page: add some with the star in Confluence.',
    noWatched: 'No watched page.',
    truncated: {
      one: 'List limited to the first page.',
      other: 'List limited to the first {count} pages.',
    },
  },
};
