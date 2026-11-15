import { ai } from './ai';
import { appearance } from './appearance';
import { common } from './common';
import { cover } from './cover';
import { database } from './database';
import { diagram } from './diagram';
import { errors, errorsBare } from './errors';
import { exporting } from './exporting';
import { ink } from './ink';
import { pages } from './pages';
import { portfolio } from './portfolio';
import { samples } from './samples';
import { settings } from './settings';
import { shell } from './shell';
import { sync } from './sync';
import { templates } from './templates';
import { trash } from './trash';

/**
 * Référence des traductions : son type définit les clés (voir `src/i18n/index.ts`). Les textes
 * sont rangés par zone, un fichier par zone et par langue (mêmes fichiers en `en/` et `sr/`).
 */
export const fr = {
  common,
  cover,
  database,
  diagram,
  pages,
  portfolio,
  settings,
  trash,
  ai,
  appearance,
  exporting,
  ink,
  samples,
  shell,
  sync,
  templates,
  errors,
  errorsBare,
};
