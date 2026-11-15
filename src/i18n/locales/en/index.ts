import type { Messages } from '../../index';
import { common } from './common';
import { cover } from './cover';
import { database } from './database';
import { errors, errorsBare } from './errors';
import { settings } from './settings';

export const en: Messages = { common, cover, database, settings, errors, errorsBare };
