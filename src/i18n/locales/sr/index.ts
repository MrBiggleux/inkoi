import type { Messages } from '../../index';
import { common } from './common';
import { diagram } from './diagram';
import { errors, errorsBare } from './errors';
import { pages } from './pages';
import { portfolio } from './portfolio';
import { settings } from './settings';

export const sr: Messages = { common, diagram, pages, portfolio, settings, errors, errorsBare };
