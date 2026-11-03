import type { Messages } from '../../index';

export const settings: Messages['settings'] = {
  title: 'Settings',
  sectionsLabel: 'Settings sections',
  sections: {
    general: 'General',
    appearance: 'Appearance',
    ai: 'Artificial intelligence',
    connectors: 'Connectors',
    sync: 'Sync',
    data: 'Data',
  },
  general: {
    language: 'Language',
    languageHint:
      'Language of the interface, dates and numbers. On first launch, the system language.',
    partial: 'The translation is progressing screen by screen: some texts are still in French.',
  },
  ai: {
    providers: {
      local: 'Local model',
      compatible: 'OpenAI compatible',
    },
    tiers: {
      fast: 'Fast and affordable',
      balanced: 'Balanced',
      capable: 'Most capable',
    },
  },
  connectors: {
    localNetwork: 'Server on the local network',
    localNetworkHint:
      'For security, Notylus only reaches the public internet. Turn this on for a Data Center hosted by your company (private address, VPN).',
    localNetworkSuggested: 'This address looks local: the option is probably needed.',
  },
};
