import { backend } from '@/lib/backend';
import { t } from '@/i18n';
import { useToasts } from '@/store/toasts';

/**
 * Au lancement : prévient si le trousseau du système a été refusé ou verrouillé (les secrets
 * manquent jusqu'au lancement suivant), ou si l'élément des secrets était illisible et a été copié
 * en quarantaine (son nom, pour le retrouver dans Trousseaux d'accès). Le message reste affiché
 * jusqu'à ce qu'on le ferme, et dans le centre de notifications.
 */
export async function warnAboutKeychain(): Promise<void> {
  const status = await backend.secretsStatus().catch(() => null);
  if (!status) return;
  const { push } = useToasts.getState();
  if (status.quarantine) {
    push(
      { kind: 'error', message: t('notices.keychain.quarantine', { name: status.quarantine }) },
      0,
    );
  }
  if (status.unread) push({ kind: 'error', message: t('notices.keychain.unread') }, 0);
}
