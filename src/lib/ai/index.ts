import { t } from '@/i18n';
import { backend } from '../backend';
import type { AiRequest, AiText } from './types';

export * from './types';
export { providerName, tierName } from './names';
// Catalogue des fournisseurs et lecture des réponses : kit du Bestiaire (`@bestiaire/ai`, copie
// générée du catalogue du crate `bestiaire-ai`), à la place de l'ancien `providers.ts`.
export {
  AI_PROVIDERS,
  COMPATIBLE_EXAMPLES,
  COPILOT_AUTO,
  COPILOT_INSTALL_URL,
  DEFAULT_LOCAL_URL,
  DEFAULT_MODELS,
  formatPrice,
  KEYED_PROVIDERS,
  knownModels,
  LOCAL_SERVERS,
  localServerOf,
  providerInfo,
  withoutThinking,
} from '@bestiaire/ai';

/** Demande en cours : son texte arrive au fil de l'eau, `cancel` l'interrompt. */
export interface AiRun {
  done: Promise<AiText>;
  cancel: () => void;
}

/**
 * Envoie une demande au fournisseur choisi dans les réglages. Dans l'application, elle passe par
 * le cœur Rust (la clé ne quitte pas le trousseau) ; `onText` reçoit chaque morceau de texte.
 *
 * Astuce React : renvoyer `cancel` avec la promesse permet au composant d'arrêter la demande
 * (bouton Arrêter, fermeture du menu) sans garder d'état global.
 */
export function startCompletion(request: AiRequest, onText: (chunk: string) => void): AiRun {
  const opId = crypto.randomUUID();
  return {
    done: backend.aiComplete({ ...request, opId }, onText),
    cancel: () => void backend.aiCancel(opId),
  };
}

/**
 * Actions IA prêtes à l'emploi, appliquées à une sélection de texte. Le libellé est lu dans la
 * langue courante à chaque accès (accesseur) ; les consignes envoyées au modèle restent en
 * français (elles demandent de répondre dans la langue du texte).
 */
export const AI_ACTIONS = [
  {
    id: 'improve',
    get label() {
      return t('ai.actions.improve');
    },
    prompt:
      'Améliore le style et la clarté du texte suivant, en conservant sa langue et son sens. Réponds uniquement avec le texte réécrit.',
  },
  {
    id: 'summarize',
    get label() {
      return t('ai.actions.summarize');
    },
    prompt: "Résume le texte suivant en quelques points clés, dans sa langue d'origine.",
  },
  {
    id: 'continue',
    get label() {
      return t('ai.actions.continue');
    },
    prompt:
      'Poursuis le texte suivant de façon naturelle, dans le même ton et la même langue. Réponds uniquement avec la suite.',
  },
  {
    id: 'translate-en',
    get label() {
      return t('ai.actions.translateEn');
    },
    prompt: 'Traduis le texte suivant en anglais. Réponds uniquement avec la traduction.',
  },
  {
    id: 'todo',
    get label() {
      return t('ai.actions.todo');
    },
    prompt:
      'Extrais du texte suivant la liste des actions à faire, une par ligne, sans commentaire.',
  },
] as const;

export type AiActionId = (typeof AI_ACTIONS)[number]['id'];

/** Lance une action sur le texte choisi ; le résultat arrive en flux (`onText`). */
export function runAiAction(
  actionId: AiActionId,
  text: string,
  onText: (chunk: string) => void,
): AiRun {
  const action = AI_ACTIONS.find((a) => a.id === actionId)!;
  return startCompletion(
    {
      system: "Tu es l'assistant d'écriture intégré à Notylus, une application de prise de notes.",
      prompt: `${action.prompt}\n\n---\n${text}`,
      maxTokens: 4096,
      effort: actionId === 'summarize' || actionId === 'todo' ? 'low' : 'medium',
    },
    onText,
  );
}

/** Consigne libre de l'utilisateur sur le texte choisi (« Demander à l'IA »). */
export function runAiInstruction(
  instruction: string,
  text: string,
  onText: (chunk: string) => void,
): AiRun {
  return startCompletion(
    {
      system:
        "Tu es l'assistant d'écriture intégré à Notylus, une application de prise de notes. Réponds uniquement avec le texte demandé, dans la langue du texte d'origine, sans commentaire.",
      prompt: `${instruction}\n\n---\n${text}`,
      maxTokens: 4096,
    },
    onText,
  );
}
