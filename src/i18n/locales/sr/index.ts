import type { Messages } from '../../index';
import { common } from './common';
import { database } from './database';
import { errors, errorsBare } from './errors';
import { settings } from './settings';

export const sr: Messages = { common, database, settings, errors, errorsBare };
