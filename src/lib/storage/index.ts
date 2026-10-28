import { isTauri } from '../platform';
import { createIndexedDbStorage } from './indexeddb';
import { tauriStorage } from './tauri';
import type { Storage } from './types';

export type { Storage } from './types';

export const storage: Storage = isTauri ? tauriStorage : createIndexedDbStorage();
