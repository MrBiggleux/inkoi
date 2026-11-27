import { withoutThinking as withoutThinkingText } from '@bestiaire/ai';
import { t } from '@/i18n';
import { backend } from '../backend';
import { BackendError } from '../backend/errors';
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
  const done = (async () => {
    // Journal intime (#111) : rien ne part sans une confirmation qui montre le texte envoyé.
    if (beforeSend && !(await beforeSend(request))) throw new BackendError('cancelled');
    return backend.aiComplete({ ...request, opId }, onText);
  })();
  return { done, cancel: () => void backend.aiCancel(opId) };
}

/** Garde appelée avant chaque envoi : `false` l'annule (`cancelled`). */
let beforeSend: ((request: AiRequest) => Promise<boolean>) | null = null;

/** Passe la garde des envois (journal verrouillable) ; `false` : l'envoi est annulé. */
export async function passesAiGuard(request: AiRequest): Promise<boolean> {
  return !beforeSend || (await beforeSend(request));
}

/** Installe la garde des envois (journal verrouillable, `features/journal/aiGuard.ts`). */
export function setAiGuard(guard: ((request: AiRequest) => Promise<boolean>) | null) {
  beforeSend = guard;
}

/** Consigne commune : le texte choisi arrive en Markdown, la réponse aussi (blocs insérables). */
const WRITER =
  "Tu es l'assistant d'écriture intégré à Inkoi, une application de prise de notes. Le texte fourni est en Markdown ; réponds en Markdown (titres, listes, cases à cocher, gras) quand la structure s'y prête, sans bloc de code autour ni commentaire.";

/**
 * Actions IA prêtes à l'emploi, appliquées à une sélection ou à un bloc. Le libellé est lu dans
 * la langue courante à chaque accès (accesseur) ; les consignes envoyées au modèle restent en
 * français (elles demandent de répondre dans la langue du texte). La traduction a sa propre
 * entrée (`runAiTranslation`), avec la langue choisie.
 */
export const AI_ACTIONS = [
  {
    id: 'improve',
    get label() {
      return t('ai.actions.improve');
    },
    prompt:
      'Améliore le style et la clarté du texte suivant, en conservant sa langue, son sens et sa structure. Réponds uniquement avec le texte réécrit.',
  },
  {
    id: 'rephrase',
    get label() {
      return t('ai.actions.rephrase');
    },
    prompt:
      'Reformule le texte suivant avec d’autres mots, dans la même langue et le même ton, sans changer le sens. Réponds uniquement avec la reformulation.',
  },
  {
    id: 'summarize',
    get label() {
      return t('ai.actions.summarize');
    },
    prompt:
      "Résume le texte suivant en quelques points clés (liste à puces), dans sa langue d'origine.",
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
    id: 'todo',
    get label() {
      return t('ai.actions.todo');
    },
    prompt:
      'Extrais du texte suivant la liste des actions à faire, sous forme de cases à cocher Markdown (« - [ ] action »), une par ligne, dans la langue du texte, sans commentaire.',
  },
] as const;

export type AiActionId = (typeof AI_ACTIONS)[number]['id'];

/** Lance une action sur le texte choisi (Markdown) ; le résultat arrive en flux (`onText`). */
export function runAiAction(
  actionId: AiActionId,
  text: string,
  onText: (chunk: string) => void,
): AiRun {
  const action = AI_ACTIONS.find((a) => a.id === actionId)!;
  return startCompletion(
    {
      system: WRITER,
      prompt: `${action.prompt}\n\n---\n${text}`,
      maxTokens: 4096,
      effort: actionId === 'summarize' || actionId === 'todo' ? 'low' : 'medium',
    },
    onText,
  );
}

/**
 * Langues proposées pour la traduction (codes BCP 47). Leurs noms viennent de
 * `Intl.DisplayNames`, dans la langue de l'interface pour l'affichage et en français pour la
 * consigne : aucun nom écrit en dur.
 */
export const TRANSLATION_LANGUAGES = ['fr', 'en', 'sr-Latn', 'de', 'es', 'it', 'pt', 'nl'] as const;
export type TranslationLanguage = (typeof TRANSLATION_LANGUAGES)[number];

/** Nom d'une langue dans `locale` (« anglais », « English »…), ou son code faute de mieux. */
export function languageName(code: string, locale: string): string {
  try {
    const name = new Intl.DisplayNames([locale], { type: 'language' }).of(code) ?? code;
    return name.charAt(0).toLocaleUpperCase(locale) + name.slice(1);
  } catch {
    return code;
  }
}

/** Consigne de traduction d'un texte Markdown, structure et liens gardés. */
export function translationPrompt(language: string, text: string): string {
  return `Traduis en ${languageName(language, 'fr').toLowerCase()} le texte Markdown suivant. Garde exactement sa structure (titres, listes, cases à cocher, liens, gras, italique) ; ne traduis ni les adresses ni le code. Réponds uniquement par le texte traduit.\n\n---\n${text}`;
}

/** Traduit le texte choisi dans `language` (code de `TRANSLATION_LANGUAGES`). */
export function runAiTranslation(
  language: string,
  text: string,
  onText: (chunk: string) => void,
): AiRun {
  return startCompletion(
    { system: WRITER, prompt: translationPrompt(language, text), maxTokens: 4096, effort: 'low' },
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
      system: `${WRITER} Réponds uniquement avec le texte demandé, dans la langue du texte d'origine.`,
      prompt: `${instruction}\n\n---\n${text}`,
      maxTokens: 4096,
    },
    onText,
  );
}

/** Actions de la commande « / IA » sur la page : la page (ou le texte avant le curseur) en contexte. */
export const PAGE_PROMPTS = {
  summarize:
    'Résume la page fournie en contexte en quelques points clés (liste à puces), dans sa langue.',
  continue:
    'Poursuis le texte fourni en contexte (il s’arrête là où la suite doit commencer), de façon naturelle, dans le même ton et la même langue. Réponds uniquement avec la suite.',
} as const;

/**
 * Écriture demandée depuis la commande « / IA » (#21) : la consigne seule, ou avec un contexte que
 * l'utilisateur a choisi d'envoyer (la page, le texte avant le curseur).
 */
export function runAiWrite(
  instruction: string,
  context: string | null,
  onText: (chunk: string) => void,
): AiRun {
  return startCompletion(
    {
      system: `${WRITER} Réponds uniquement avec le texte demandé, prêt à être inséré dans la page, dans la langue de la consigne.`,
      prompt: context?.trim()
        ? `${instruction}\n\nContexte (contenu de la page) :\n---\n${context}`
        : instruction,
      maxTokens: 4096,
    },
    onText,
  );
}

/**
 * Réponse prête à insérer : raisonnement retiré, et bloc de code Markdown autour du texte enlevé
 * (certains modèles l'ajoutent malgré la consigne).
 */
export function cleanAnswer(text: string): string {
  const answer = withoutThinkingText(text).trim();
  const fenced = /^```(?:markdown|md)?\s*\n([\s\S]*?)\n```$/i.exec(answer);
  return (fenced ? fenced[1] : answer).trim();
}

/** Tâches d'une réponse : cases à cocher, puces ou lignes simples, sans doublon. */
export function tasksFromAnswer(text: string): string[] {
  const tasks = cleanAnswer(text)
    .split(/\r?\n/)
    .map((line) =>
      line
        .trim()
        .replace(/^(?:[-*+]|\d{1,3}[.)])\s+/, '')
        .replace(/^\[[ xX]\]\s+/, '')
        .trim(),
    )
    .filter((line) => line && !/^#{1,6}\s/.test(line));
  return [...new Set(tasks)];
}
