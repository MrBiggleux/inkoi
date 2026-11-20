import { t } from '@/i18n';
import { backend } from '@/lib/backend';
import { useAi } from '@/store/ai';
import { useToasts } from '@/store/toasts';
import { useUiStore } from '@/store/ui';

/** Réglage du moteur : l'invitation a déjà été montrée (une seule fois). */
const KEY = 'ui.aiInvite';

/**
 * Invitation à l'IA (#303). L'IA reste désactivée par défaut : rien n'est choisi ni envoyé. Mais
 * si GitHub Copilot CLI est installé et connecté sur le poste, l'utilisateur l'apprend une fois,
 * avec un bouton vers Réglages › IA.
 */
export async function inviteToAi(): Promise<void> {
  try {
    if ((await backend.getSetting(KEY)) !== null) return;
    await useAi.getState().load();
    if (useAi.getState().config) return;
    const copilot = await backend.aiCopilotStatus();
    if (!copilot.installed || !copilot.auth) return;
    await backend.setSetting(KEY, 'shown');
    useToasts.getState().push(
      {
        kind: 'info',
        message: t('ai.invite.copilot'),
        action: {
          label: t('ai.invite.configure'),
          run: () => useUiStore.getState().openSettings('ai'),
        },
      },
      15000,
    );
  } catch {
    // Pas de CLI, moteur indisponible : pas d'invitation.
  }
}
