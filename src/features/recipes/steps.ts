/**
 * Bloc Étapes (D7.5) : étapes numérotées ; une durée écrite dans l'étape (« Cuire 12 min »,
 * « Laisser reposer 1 h 30 ») propose un minuteur. Module pur, testé (`steps.test.ts`).
 */

export interface Step {
  /** Identifiant stable de l'étape : son minuteur la suit quand le texte change. */
  id: string;
  text: string;
}

const id = () => Math.random().toString(36).slice(2, 10);

/** Attributs lus avec prudence ; une étape sans identifiant en reçoit un. */
export function readSteps(attrs: unknown): Step[] {
  const items = (attrs as { items?: unknown } | null)?.items;
  return (Array.isArray(items) ? items : [])
    .filter((s): s is Partial<Step> => !!s && typeof s === 'object')
    .map((s) => ({
      id: typeof s.id === 'string' && s.id ? s.id : id(),
      text: typeof s.text === 'string' ? s.text : '',
    }));
}

/** Lignes saisies → étapes ; une étape dont le texte est inchangé garde son identifiant. */
export function parseSteps(text: string, previous: readonly Step[] = []): Step[] {
  const pool = [...previous];
  return text
    .split('\n')
    .map((l) => l.trim().replace(/^\d+[.)]\s+/, ''))
    .filter(Boolean)
    .map((line) => {
      const found = pool.findIndex((s) => s.text === line);
      const kept = found >= 0 ? pool.splice(found, 1)[0] : null;
      return { id: kept?.id ?? id(), text: line };
    });
}

const num = (s: string) => Number(s.replace(',', '.'));

/**
 * Durée écrite dans une étape, en secondes ; la première trouvée, `null` sans durée. Heures
 * (« 1 h 30 », « 2 heures »), minutes (« 12 min », « 1,5 minute »), secondes (« 30 s ») ; en
 * français, en anglais et en serbe.
 */
export function parseDuration(text: string): number | null {
  const s = text.toLowerCase();
  const hours = s.match(
    /(\d+(?:[.,]\d+)?)\s*(?:h|heures?|hours?|hrs?|sat[ai]?)(?![a-zà-ž])(?:\s*(\d{1,2})(?:\s*(?:min|mn|minutes?|minuta?))?(?![a-zà-ž]))?/,
  );
  const minutes = s.match(/(\d+(?:[.,]\d+)?)\s*(?:min|mn|minutes?|minuta?|mins?)(?![a-zà-ž])/);
  const seconds = s.match(/(\d+)\s*(?:s|sec|secondes?|seconds?|sekund[ie]?)(?![a-zà-ž])/);
  const found = [
    hours && { at: hours.index!, value: num(hours[1]) * 3600 + (Number(hours[2]) || 0) * 60 },
    minutes && { at: minutes.index!, value: num(minutes[1]) * 60 },
    seconds && { at: seconds.index!, value: Number(seconds[1]) },
  ].filter((f): f is { at: number; value: number } => !!f && f.value > 0);
  if (!found.length) return null;
  return Math.round(found.sort((a, b) => a.at - b.at)[0].value);
}

/** Temps restant lisible : « 4:05 », « 1:02:09 ». */
export function formatClock(seconds: number): string {
  const s = Math.max(0, Math.ceil(seconds));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const r = s % 60;
  const pad = (n: number) => String(n).padStart(2, '0');
  return h ? `${h}:${pad(m)}:${pad(r)}` : `${m}:${pad(r)}`;
}
