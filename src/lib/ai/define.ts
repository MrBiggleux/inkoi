import { languageName, startCompletion, withoutThinking, type AiRun } from './index';

/**
 * Définition d'un mot ou d'une expression par l'IA, en complément du correcteur orthographique.
 * Seuls partent l'expression et la phrase qui l'entoure (pour lever les ambiguïtés : « avocat »
 * le fruit ou le métier), jamais le document. La réponse est un petit JSON lu ici, avec un repli
 * sur le texte brut si le modèle n'a pas suivi le format. Logique pure, testée.
 */

/** Au-delà, ce n'est plus une expression : le menu propose les autres actions IA. */
export const MAX_TERM_LENGTH = 80;
/** Contexte envoyé de part et d'autre de l'expression, en caractères. */
const CONTEXT = 220;

export interface Definition {
  /** Le mot ou l'expression, sous sa forme de dictionnaire (« courir » pour « courait »). */
  lemma: string;
  /** Nature (nom masculin, verbe, locution…), dans la langue de la réponse. */
  partOfSpeech?: string;
  /** Sens dans ce contexte, puis éventuellement d'autres sens courants. */
  senses: string[];
  /** Registre (familier, soutenu, technique…), s'il y a lieu. */
  register?: string;
  synonyms: string[];
}

/** Expression utilisable : non vide, sur une ligne, pas trop longue. */
export function definableTerm(text: string): string | null {
  const term = text.replace(/\s+/g, ' ').trim();
  if (!term || term.length > MAX_TERM_LENGTH || !/\p{L}/u.test(term)) return null;
  return term;
}

/**
 * Phrase autour de l'expression : de la ponctuation forte qui précède à celle qui suit, bornée à
 * `CONTEXT` caractères de chaque côté (« … » marque une coupure).
 */
export function contextAround(text: string, from: number, to: number): string {
  const start = Math.max(0, from - CONTEXT);
  const end = Math.min(text.length, to + CONTEXT);
  let before = text.slice(start, from);
  let after = text.slice(to, end);
  const stop = Math.max(
    before.lastIndexOf('. '),
    before.lastIndexOf('! '),
    before.lastIndexOf('? '),
  );
  if (stop >= 0) before = before.slice(stop + 2);
  else if (start > 0) before = `…${before.replace(/^\S*\s/, '')}`;
  const next = after.search(/[.!?…](\s|$)/);
  if (next >= 0) after = after.slice(0, next + 1);
  else if (end < text.length) after = `${after.replace(/\s\S*$/, '')}…`;
  return `${before}${text.slice(from, to)}${after}`.replace(/\s+/g, ' ').trim();
}

/** Consigne : définition dans `language` (langue de l'interface), au format JSON. */
export function definitionPrompt(term: string, context: string, language: string): string {
  const name = languageName(language, 'fr').toLowerCase();
  return [
    `Donne la définition de l'expression « ${term} » telle qu'elle est employée dans la phrase ci-dessous.`,
    `Réponds en ${name}, uniquement avec un objet JSON de la forme :`,
    '{"lemma": "forme de dictionnaire", "partOfSpeech": "nature", "senses": ["sens dans ce contexte", "autre sens courant"], "register": "registre ou chaîne vide", "synonyms": ["synonyme"]}',
    'Le premier sens est celui de la phrase ; au plus trois sens, quatre synonymes, chaque sens en une phrase.',
    "Pour un nom propre, une marque ou un sigle, explique ce qu'il désigne. Si l'expression n'existe pas, dis-le dans le premier sens.",
    '',
    '---',
    context || term,
  ].join('\n');
}

const strings = (value: unknown, max: number): string[] =>
  Array.isArray(value)
    ? value
        .filter((v): v is string => typeof v === 'string')
        .map((v) => v.trim())
        .filter(Boolean)
        .slice(0, max)
    : [];

const optional = (value: unknown): string | undefined =>
  typeof value === 'string' && value.trim() ? value.trim() : undefined;

/** Lit la réponse : JSON (dans un bloc de code ou non), sinon le texte en un seul sens. */
export function parseDefinition(answer: string, term: string): Definition {
  const text = withoutThinking(answer).trim();
  const json = /\{[\s\S]*\}/.exec(text)?.[0];
  if (json) {
    try {
      const value = JSON.parse(json) as Record<string, unknown>;
      const senses = strings(value.senses ?? (value.definition ? [value.definition] : []), 3);
      if (senses.length)
        return {
          lemma: optional(value.lemma) ?? term,
          partOfSpeech: optional(value.partOfSpeech),
          senses,
          register: optional(value.register),
          synonyms: strings(value.synonyms, 4),
        };
    } catch {
      // Pas du JSON : repli ci-dessous.
    }
  }
  const plain = text.replace(/^```\w*\s*|```$/g, '').trim();
  return { lemma: term, senses: plain ? [plain] : [], synonyms: [] };
}

/** Texte d'une définition pour une note de bas de page : « lemme (nature) : sens. » */
export function definitionNote(definition: Definition): string {
  const head = definition.partOfSpeech
    ? `${definition.lemma} (${definition.partOfSpeech})`
    : definition.lemma;
  const sense = definition.senses[0] ?? '';
  return `${head} : ${sense}`.trim();
}

/**
 * Réponses déjà reçues dans cette session (même expression, même phrase, même langue) : une
 * question n'est pas reposée. Gardées en mémoire seulement, jamais enregistrées.
 */
const cache = new Map<string, Definition>();
const MAX_CACHE = 200;

export const definitionKey = (term: string, context: string, language: string) =>
  `${language}\u0000${term.toLowerCase()}\u0000${context}`;

export function cachedDefinition(key: string): Definition | undefined {
  return cache.get(key);
}

export function rememberDefinition(key: string, definition: Definition) {
  if (cache.size >= MAX_CACHE) cache.delete(cache.keys().next().value!);
  cache.set(key, definition);
}

/** Demande la définition ; le texte arrive au fil de l'eau (`onText`). */
export function runDefinition(
  term: string,
  context: string,
  language: string,
  onText: (chunk: string) => void,
): AiRun {
  return startCompletion(
    {
      system:
        "Tu es le dictionnaire intégré à Inkoi, une application d'écriture. Tu réponds de façon exacte et concise, sans inventer de sens.",
      prompt: definitionPrompt(term, context, language),
      maxTokens: 600,
      effort: 'low',
    },
    onText,
  );
}
