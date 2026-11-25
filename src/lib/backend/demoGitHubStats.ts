import type { ContributorStats, WeekActivity } from '@bestiaire/connectors';

/*
 * Statistiques simulées (C3.9) pour le moteur de démonstration, même forme que
 * `contributor_stats` du kit : semaines de la période, compteurs, personnes actives.
 * Toujours les mêmes pour un dépôt et une personne. N'importe que des types.
 */

const WEEK = 7 * 86_400;
const PEOPLE = ['camille-demo', 'zoe-demo', 'lea-demo', 'sam-demo', 'acme-bot'];

/** Petit générateur déterministe (mulberry32) amorcé par un texte. */
function random(seed: string): () => number {
  let h = 1779033703;
  for (const c of seed) h = Math.imul(h ^ c.charCodeAt(0), 3432918353);
  return () => {
    h = (h + 0x6d2b79f5) | 0;
    let t = Math.imul(h ^ (h >>> 15), 1 | h);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function weeksOf(repo: string, login: string, count: number, now: number): WeekActivity[] {
  const rand = random(`${repo}|${login}`);
  // Début de semaine (dimanche 00:00 UTC), comme GitHub ; le 1er janvier 1970 était un jeudi.
  const current = now - ((now + 4 * 86_400) % WEEK);
  const busy = login === PEOPLE[0] ? 1 : 0.3 + rand() * 0.5;
  return Array.from({ length: count }, (_, i) => {
    const quiet = rand() < 0.18;
    const commits = quiet ? 0 : Math.round((2 + rand() * 12) * busy);
    return {
      week: current - (count - 1 - i) * WEEK,
      commits,
      additions: commits * Math.round(15 + rand() * 90),
      deletions: commits * Math.round(4 + rand() * 40),
    };
  });
}

export function demoContributorStats(
  repo: string,
  login: string,
  weeksCount: number,
  computing: boolean,
  now = Math.floor(Date.now() / 1000),
): ContributorStats {
  const rand = random(`${repo}|${login}|counts`);
  const scale = weeksCount / 12;
  const counts = {
    pullsOpened: Math.round((3 + rand() * 9) * scale),
    pullsMerged: 0,
    pullsReviewed: Math.round((2 + rand() * 14) * scale),
    issuesOpened: Math.round((1 + rand() * 8) * scale),
    issuesClosed: 0,
  };
  counts.pullsMerged = Math.round(counts.pullsOpened * (0.5 + rand() * 0.4));
  counts.issuesClosed = Math.round(counts.issuesOpened * (0.3 + rand() * 0.6));
  if (computing)
    return {
      repo,
      login,
      weeksCount,
      weeks: [],
      commits: 0,
      additions: 0,
      deletions: 0,
      counts,
      contributors: [],
      computing: true,
    };
  const people = PEOPLE.includes(login) ? PEOPLE : [login, ...PEOPLE];
  const contributors = people
    .map((name) => ({
      login: name,
      avatarUrl: null,
      commits: weeksOf(repo, name, weeksCount, now).reduce((n, w) => n + w.commits, 0),
    }))
    .filter((c) => c.commits > 0)
    .sort((a, b) => b.commits - a.commits || a.login.localeCompare(b.login));
  const weeks = weeksOf(repo, login, weeksCount, now);
  const sum = (key: 'commits' | 'additions' | 'deletions') => weeks.reduce((n, w) => n + w[key], 0);
  return {
    repo,
    login,
    weeksCount,
    weeks,
    commits: sum('commits'),
    additions: sum('additions'),
    deletions: sum('deletions'),
    counts,
    contributors,
    computing: false,
  };
}
