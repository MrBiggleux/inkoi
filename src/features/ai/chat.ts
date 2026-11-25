import type { AiRequest } from '@/lib/ai';
import type { ToolActivity } from '@/lib/ai/tools';

/**
 * Discussion avec l'IA (#7) : logique pure, testée (`chat.test.ts`). Le contrat d'Inkoi envoie une
 * consigne et un message (`AiRequest`) : la conversation part en transcription, ce qui marche avec
 * tous les fournisseurs. La page n'est ajoutée qu'avec l'accord de l'utilisateur, et jamais un
 * journal verrouillé (`isLockedJournal`).
 */

export interface ChatMessage {
  id: string;
  role: 'user' | 'assistant';
  text: string;
  /** Réponse interrompue (Arrêter) ou en erreur. */
  cancelled?: boolean;
  /** Appels d'outils des connecteurs faits pour cette réponse (C4b.1). */
  tools?: ToolActivity[];
  error?: boolean;
}

/** Page envoyée en contexte : titre et contenu en Markdown. */
export interface ChatPage {
  title: string;
  markdown: string;
}

/** Action personnelle : consigne enregistrée, proposée dans la discussion et sur la sélection. */
export interface PersonalAction {
  id: string;
  name: string;
  prompt: string;
}

/** Taille gardée de l'historique et de la page (caractères), loin des limites des modèles. */
export const HISTORY_CHARS = 24_000;
export const PAGE_CHARS = 40_000;

/**
 * Journal verrouillé (D5, phase 4) : `page_meta.appearance.journal.locked`. Il n'est jamais
 * proposé en contexte, quoi qu'on coche.
 */
export const isLockedJournal = (appearance: unknown): boolean =>
  (appearance as { journal?: { locked?: unknown } } | null | undefined)?.journal?.locked === true;

/** Derniers messages qui tiennent dans `max` caractères (le plus récent est toujours gardé). */
export function recentMessages(messages: readonly ChatMessage[], max = HISTORY_CHARS) {
  const kept: ChatMessage[] = [];
  let size = 0;
  for (let i = messages.length - 1; i >= 0; i--) {
    const message = messages[i];
    if (message.error) continue;
    size += message.text.length;
    if (kept.length && size > max) break;
    kept.unshift(message);
  }
  return kept;
}

/** Demande pour la conversation : consigne (avec la page si accordée) et transcription. */
export function chatRequest(messages: readonly ChatMessage[], page: ChatPage | null): AiRequest {
  const history = recentMessages(messages);
  const last = history[history.length - 1];
  const earlier = history.slice(0, -1);
  let system =
    "Tu es l'assistant de discussion intégré à Inkoi, une application de prise de notes. Réponds dans la langue de l'utilisateur, en Markdown (titres, listes, cases à cocher, gras) quand la structure s'y prête, sans bloc de code autour de toute la réponse.";
  if (page) {
    const truncated = page.markdown.length > PAGE_CHARS;
    const content = truncated ? `${page.markdown.slice(0, PAGE_CHARS)}\n\n[…]` : page.markdown;
    system += `\n\nL'utilisateur a partagé la page « ${page.title} » ; appuie-toi dessus pour répondre${truncated ? ' (seul le début est fourni)' : ''} :\n\n${content}`;
  }
  const transcript = earlier
    .map((m) => `${m.role === 'user' ? 'Utilisateur' : 'Assistant'} :\n${m.text}`)
    .join('\n\n');
  const prompt = transcript
    ? `Conversation jusqu'ici :\n\n${transcript}\n\n---\n${last?.text ?? ''}`
    : (last?.text ?? '');
  return { system, prompt, maxTokens: 4096 };
}

/** Consigne ajoutée quand les outils des connecteurs sont proposés (C4b.1). */
export const TOOLS_HINT =
  "\n\nTu peux utiliser les outils des connecteurs de l'utilisateur (GitHub, Jira…) pour lire ses données ou agir pour lui. Une écriture n'est faite qu'après son accord explicite : propose-la, n'en fais pas plus que demandé, et dis-lui ce qui a été fait ou refusé.";

/** Actions personnelles lues telles quelles : entrées incomplètes ou en double retirées. */
export function readPersonalActions(value: unknown): PersonalAction[] {
  if (!Array.isArray(value)) return [];
  const seen = new Set<string>();
  return value.filter((raw): raw is PersonalAction => {
    const a = raw as Partial<PersonalAction> | null;
    if (!a || typeof a.id !== 'string' || seen.has(a.id)) return false;
    if (typeof a.name !== 'string' || !a.name.trim()) return false;
    if (typeof a.prompt !== 'string' || !a.prompt.trim()) return false;
    seen.add(a.id);
    return true;
  });
}
