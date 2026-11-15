import type { Messages } from '../../index';
import { ai } from './ai';
import { common } from './common';
import { cover } from './cover';
import { database } from './database';
import { diagram } from './diagram';
import { errors, errorsBare } from './errors';
import { pages } from './pages';
import { portfolio } from './portfolio';
import { settings } from './settings';
import { shell } from './shell';
import { sync } from './sync';
import { trash } from './trash';

export const sr: Messages = {
  common,
  cover,
  database,
  diagram,
  pages,
  portfolio,
  settings,
  trash,
  ai,
  shell,
  sync,
  errors,
  errorsBare,
};
