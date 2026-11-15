import { common } from './common';
import { errors, errorsBare } from './errors';
import { settings } from './settings';
import { trash } from './trash';

/**
 * Référence des traductions : son type définit les clés (voir `src/i18n/index.ts`). Les textes
 * sont rangés par zone, un fichier par zone et par langue (mêmes fichiers en `en/` et `sr/`).
 */
export const fr = { common, settings, trash, errors, errorsBare };
