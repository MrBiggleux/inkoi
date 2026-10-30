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
};
