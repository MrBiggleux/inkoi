import { backend } from './backend';

/** Notification système (centre de notifications de l'OS ou du navigateur). */
export const notify = (title: string, body: string): Promise<void> => backend.notify(title, body);
