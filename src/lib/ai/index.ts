import { backend } from '../backend';
import type { Completion, CompletionRequest } from './types';

export * from './types';

/** Réponse du fournisseur configuré : par le cœur Rust dans l'app, la clé n'en sort pas. */
export const complete = (request: CompletionRequest): Promise<Completion> =>
  backend.aiComplete(request);

/** Actions IA prêtes à l'emploi, appliquées à une sélection de texte. */
export const AI_ACTIONS = [
  {
    id: 'improve',
    label: "Améliorer l'écriture",
    prompt:
      'Améliore le style et la clarté du texte suivant, en conservant sa langue et son sens. Réponds uniquement avec le texte réécrit.',
  },
  {
    id: 'summarize',
    label: 'Résumer',
    prompt: "Résume le texte suivant en quelques points clés, dans sa langue d'origine.",
  },
  {
    id: 'continue',
    label: 'Continuer',
    prompt:
      'Poursuis le texte suivant de façon naturelle, dans le même ton et la même langue. Réponds uniquement avec la suite.',
  },
  {
    id: 'translate-en',
    label: 'Traduire en anglais',
    prompt: 'Traduis le texte suivant en anglais. Réponds uniquement avec la traduction.',
  },
  {
    id: 'todo',
    label: 'Extraire les tâches',
    prompt:
      'Extrais du texte suivant la liste des actions à faire, une par ligne, sans commentaire.',
  },
] as const;

export type AiActionId = (typeof AI_ACTIONS)[number]['id'];

export function runAiAction(actionId: AiActionId, text: string): Promise<Completion> {
  const action = AI_ACTIONS.find((a) => a.id === actionId)!;
  return complete({
    system: "Tu es l'assistant d'écriture intégré à Notylus, une application de prise de notes.",
    messages: [{ role: 'user', content: `${action.prompt}\n\n---\n${text}` }],
  });
}
