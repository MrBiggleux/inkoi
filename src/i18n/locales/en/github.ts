import type { Messages } from '../../index';

export const github: Messages['github'] = {
  settings: {
    server: 'Server',
    serverHint: 'github.com, or the address of your GitHub Enterprise Server',
    auth: {
      pat: 'Personal access token',
      oauth: 'GitHub sign-in',
      none: 'Public repositories only',
    },
    authHint: {
      pat: 'Classic (ghp_…) or fine-grained (github_pat_…)',
      oauth: 'Token obtained by signing in with a code',
      none: 'Anonymous reading, no token',
    },
    tokenHint: 'The token is kept in the system keychain, never in the database or a file.',
    oauthHint: 'The GitHub sign-in token stays in the system keychain.',
    anonymousHint:
      'Public repositories, read only, limited to 60 requests per hour; no projects and no writing.',
    createToken: 'Create a token (scopes pre-filled)',
    namePlaceholder: 'Personal, Work…',
    addAccount: 'Add an account',
    removeTitle: 'Remove the {name} account?',
    removeMessage: 'Its token is erased from the system keychain. You can sign in again later.',
    connectedAs: 'Signed in as @{login}',
    anonymous: 'Anonymous reading',
    rateLimit: '{remaining} of {limit} requests left',
    kinds: {
      classic: 'classic token',
      fineGrained: 'fine-grained token',
      oauth: 'GitHub sign-in',
      app: 'app token',
      unknown: 'token',
    },
    missingScopes: 'Missing scopes: {scopes}. GitHub will refuse the features that need them.',
    unknownScopes:
      'Fine-grained token: GitHub does not tell its permissions. Grant Contents and Metadata read, Issues and Pull requests write, and Projects for boards.',
    newToken: 'Create a complete token',
    orToken: 'or with a personal access token:',
    device: {
      start: 'Sign in with GitHub',
      reconnect: 'Sign in again',
      hint: 'No token to copy: a code to enter on GitHub’s page.',
      code: 'Code to enter on GitHub',
      copyAndOpen: 'Copy the code and open GitHub',
      waiting: 'Waiting for your authorization…',
      expires: 'The code is valid for {minutes} min.',
      done: 'GitHub account connected: @{login}',
    },
  },
};
