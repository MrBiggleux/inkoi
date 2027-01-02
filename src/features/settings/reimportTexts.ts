import type { MessageKey } from '@/i18n';

// Textes des réglages du réimport (`ReimportOptions`) : Craft, et les carnets d'une sauvegarde
// Goodnotes (#559).

/** Textes des deux réglages du réimport. */
export interface ReimportTexts {
  update: MessageKey;
  updateHint: MessageKey;
  replace: MessageKey;
  replaceHint: MessageKey;
}

export const CRAFT_TEXTS: ReimportTexts = {
  update: 'settings.imports.reimportUpdate',
  updateHint: 'settings.imports.reimportUpdateHint',
  replace: 'settings.imports.reimportReplace',
  replaceHint: 'settings.imports.reimportReplaceHint',
};

/** Carnets d'une sauvegarde Goodnotes (#559) : page par page, tracés toujours gardés. */
export const GOODNOTES_TEXTS: ReimportTexts = {
  update: 'goodnotes.reimport.update',
  updateHint: 'goodnotes.reimport.updateHint',
  replace: 'goodnotes.reimport.replace',
  replaceHint: 'goodnotes.reimport.replaceHint',
};
