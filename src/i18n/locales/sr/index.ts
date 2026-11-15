import type { Messages } from '../../index';
import { common } from './common';
import { cover } from './cover';
import { database } from './database';
import { errors, errorsBare } from './errors';
import { settings } from './settings';
import { trash } from './trash';

export const sr: Messages = { common, cover, database, settings, trash, errors, errorsBare };
