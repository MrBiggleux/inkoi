import type { Messages } from '../../index';
import { common } from './common';
import { errors, errorsBare } from './errors';
import { settings } from './settings';
import { trash } from './trash';

export const sr: Messages = { common, settings, trash, errors, errorsBare };
