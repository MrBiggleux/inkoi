import { isTauri } from './platform';

/** Notification système (centre de notifications de l'OS ou du navigateur). */
export async function notify(title: string, body: string): Promise<void> {
  if (isTauri) {
    const { isPermissionGranted, requestPermission, sendNotification } =
      await import('@tauri-apps/plugin-notification');
    const granted = (await isPermissionGranted()) || (await requestPermission()) === 'granted';
    if (granted) sendNotification({ title, body });
    return;
  }
  if (!('Notification' in window)) return;
  if (Notification.permission === 'default') await Notification.requestPermission();
  if (Notification.permission === 'granted') new Notification(title, { body, icon: '/icon.svg' });
}
