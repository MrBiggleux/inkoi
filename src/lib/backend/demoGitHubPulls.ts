import type {
  CheckState,
  IssueLabel,
  PullRequestLists,
  RepoPullRequest,
  ReviewState,
} from '@bestiaire/connectors';

/*
 * Pull requests simulées (C3.8) pour le moteur de démonstration, mêmes formes que
 * `pull_request_lists` du kit : les miennes, à relire, assignées et celles des dépôts des
 * propriétaires suivis. Toujours les mêmes d'un lancement à l'autre. N'importe que des types.
 */

const TITLES = [
  'Export PDF : marges du papier pointillé',
  'Recherche : ignorer les accents',
  'Synchronisation : reprise après coupure',
  'Tableau : glisser les cartes au clavier',
  'Agenda : rappels des tâches répétées',
  'Thème : contraste du mode sombre',
  'Carnet : gomme par zone plus précise',
  'Import Notion : bases liées',
  'Docs : guide de démarrage',
  'CI : cache des dépendances',
];
const REVIEWS: ReviewState[] = [
  'review-required',
  'approved',
  'changes-requested',
  'commented',
  'none',
];
const CHECKS: CheckState[] = ['success', 'pending', 'failure', 'success', 'none'];

export function demoPullRequests(
  owners: readonly string[],
  me: string,
  labels: readonly IssueLabel[],
): PullRequestLists {
  const now = Math.floor(Date.now() / 1000);
  let seed = 0;
  const make = (repo: string, author: string, extra: Partial<RepoPullRequest> = {}) => {
    const i = seed++;
    const number = 40 + i * 3;
    const pr: RepoPullRequest = {
      repo,
      id: `PR_demo${i}`,
      number,
      title: TITLES[i % TITLES.length],
      author,
      authorAvatar: null,
      sourceBranch: `demo/${i}`,
      targetBranch: 'main',
      url: `https://github.com/${repo}/pull/${number}`,
      draft: i % 7 === 3,
      state: 'open',
      review: REVIEWS[i % REVIEWS.length],
      reviewers: [],
      checks: CHECKS[i % CHECKS.length],
      checkRuns: [],
      comments: (i * 5) % 9,
      additions: 20 + ((i * 37) % 400),
      deletions: (i * 13) % 120,
      createdAt: now - (i + 2) * 86_400,
      updatedAt: now - i * 5_400,
      labels: labels.length ? [labels[i % labels.length]] : [],
      conflicts: i % 6 === 5 ? true : i % 6 === 2 ? null : false,
      ...extra,
    };
    return pr;
  };
  const carnet = 'camille-demo/carnet';
  const authored = [0, 1, 2, 3, 4].map(() => make(carnet, me));
  const reviewRequested = ['zoe-demo', 'acme-bot', 'zoe-demo', 'lea-demo'].map((author, i) =>
    make(i % 2 ? 'acme-demo/api' : carnet, author),
  );
  const assigned = ['zoe-demo', 'lea-demo', 'acme-bot'].map((author) =>
    make('acme-demo/site', author),
  );
  const watched = owners.flatMap((owner) =>
    ['carnet', 'api', 'site', 'outils', 'docs', 'sync'].map((name, i) =>
      make(`${owner}/${name}`, i % 3 ? 'zoe-demo' : me),
    ),
  );
  return {
    authored,
    reviewRequested,
    assigned,
    watched,
    totals: {
      authored: authored.length,
      reviewRequested: reviewRequested.length,
      assigned: assigned.length,
      watched: watched.length,
    },
  };
}
