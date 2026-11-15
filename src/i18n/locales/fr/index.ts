import { common } from './common';
import { diagram } from './diagram';
import { errors, errorsBare } from './errors';
import { pages } from './pages';
import { portfolio } from './portfolio';
import { settings } from './settings';

/**
 * Référence des traductions : son type définit les clés (voir `src/i18n/index.ts`). Les textes
 * sont rangés par zone, un fichier par zone et par langue (mêmes fichiers en `en/` et `sr/`).
 */
export const fr = { common, diagram, pages, portfolio, settings, errors, errorsBare };
