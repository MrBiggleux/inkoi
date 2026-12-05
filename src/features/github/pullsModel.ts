import type { PullRequestLists, RepoPullRequest } from '@bestiaire/connectors';
import { foldTerms, foldText } from '@/lib/fold';

/** Liste de PR affichée : à relire, les miennes, assignées, des dépôts suivis. */
export type PullList = 'review' | 'authored' | 'assigned' | 'watched';
export const PULL_LISTS: PullList[] = ['review', 'authored', 'assigned', 'watched'];

/** PR d'une liste lue par `pull_request_lists`. */
export function itemsOf(lists: PullRequestLists | null, list: PullList): RepoPullRequest[] {
  if (!lists) return [];
  return list === 'review'
    ? lists.reviewRequested
    : list === 'authored'
      ? lists.authored
      : list === 'assigned'
        ? lists.assigned
        : lists.watched;
}

/** Nombre total d'une liste chez GitHub (au-delà des 50 lues). */
export function totalOf(lists: PullRequestLists | null, list: PullList): number {
  if (!lists) return 0;
  const t = lists.totals;
  return list === 'review'
    ? t.reviewRequested
    : list === 'authored'
      ? t.authored
      : list === 'assigned'
        ? t.assigned
        : t.watched;
}

/** Ce qui demande l'attention sur une PR : vérifications en échec, changements demandés, conflits. */
export function attentionOf(pr: RepoPullRequest): ('checks' | 'changes' | 'conflicts')[] {
  const out: ('checks' | 'changes' | 'conflicts')[] = [];
  if (pr.checks === 'failure') out.push('checks');
  if (pr.review === 'changes-requested') out.push('changes');
  if (pr.conflicts === true) out.push('conflicts');
  return out;
}

/**
 * Recherche dans le titre, le dépôt, l'auteur, la branche et les étiquettes (tous les mots), par
 * la règle commune du repli (`foldText`, #520).
 */
export function filterPulls(items: readonly RepoPullRequest[], search: string): RepoPullRequest[] {
  const words = foldTerms(search);
  if (!words.length) return [...items];
  return items.filter((pr) => {
    const text = foldText(
      [
        pr.title,
        `${pr.repo}#${pr.number}`,
        pr.author,
        pr.sourceBranch,
        ...(pr.labels ?? []).map((l) => l.name),
      ].join(' '),
    );
    return words.every((w) => text.includes(w));
  });
}

/** Propriétaires saisis : noms GitHub valides, sans doublon (casse ignorée), 5 au plus. */
export function cleanOwners(owners: readonly string[]): string[] {
  const out: string[] = [];
  for (const raw of owners) {
    const owner = raw.trim().replace(/^@/, '');
    if (!/^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})$/.test(owner)) continue;
    if (!out.some((o) => o.toLowerCase() === owner.toLowerCase())) out.push(owner);
    if (out.length === 5) break;
  }
  return out;
}

/* ── Mémoire locale : propriétaires suivis par compte ── */

const MEMORY = 'notylus.github.pulls';

export function rememberedOwners(account: string): string[] | null {
  try {
    const raw = localStorage.getItem(MEMORY);
    const all = raw ? (JSON.parse(raw) as Record<string, string[]>) : {};
    return Array.isArray(all[account]) ? cleanOwners(all[account]) : null;
  } catch {
    return null;
  }
}

export function rememberOwners(account: string, owners: string[]) {
  try {
    const raw = localStorage.getItem(MEMORY);
    const all = raw ? (JSON.parse(raw) as Record<string, string[]>) : {};
    localStorage.setItem(MEMORY, JSON.stringify({ ...all, [account]: owners }));
  } catch {
    // Stockage indisponible : le choix n'est simplement pas gardé.
  }
}
