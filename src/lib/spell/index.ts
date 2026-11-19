import type { SpellRequest, SpellResponse } from './protocol';

export { spellTokens, type SpellToken } from './tokenize';
export * from './languages';

type DistributiveOmit<T, K extends PropertyKey> = T extends unknown ? Omit<T, K> : never;

/**
 * Client du worker d'orthographe (repris de Gitsune `src/lib/spell/index.ts`) : envoie les mots
 * inconnus, garde les réponses en cache (par combinaison de langues) et propose des suggestions.
 * Le worker n'est créé qu'au premier mot à vérifier.
 */
class SpellChecker {
  private worker: Worker | null = null;
  private nextId = 1;
  private pending = new Map<number, (response: SpellResponse) => void>();
  /** Langues (« fr+en ») → mot → correct ? */
  private cache = new Map<string, Map<string, boolean>>();

  private request(message: DistributiveOmit<SpellRequest, 'id'>): Promise<SpellResponse> {
    if (!this.worker) {
      this.worker = new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' });
      this.worker.onmessage = (event: MessageEvent<SpellResponse>) => {
        this.pending.get(event.data.id)?.(event.data);
        this.pending.delete(event.data.id);
      };
    }
    const id = this.nextId++;
    return new Promise((resolve) => {
      this.pending.set(id, resolve);
      this.worker!.postMessage({ ...message, id });
    });
  }

  /** Mots mal orthographiés parmi `words`. */
  async check(langs: readonly string[], words: Iterable<string>): Promise<Set<string>> {
    const key = langs.join('+');
    const known = this.cache.get(key) ?? new Map<string, boolean>();
    this.cache.set(key, known);
    const all = [...new Set(words)];
    const unknown = all.filter((w) => !known.has(w));
    if (unknown.length) {
      const response = await this.request({ type: 'check', langs: [...langs], words: unknown });
      if (response.type === 'check') {
        const wrong = new Set(response.wrong);
        for (const w of unknown) known.set(w, !wrong.has(w));
      }
    }
    return new Set(all.filter((w) => known.get(w) === false));
  }

  async suggest(langs: readonly string[], word: string): Promise<string[]> {
    const response = await this.request({ type: 'suggest', langs: [...langs], word });
    return response.type === 'suggest' ? response.suggestions : [];
  }
}

export const spellChecker = new SpellChecker();
