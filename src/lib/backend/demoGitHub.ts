import type {
  AccountCheck,
  Issue,
  IssueComment,
  IssueDetail,
  IssueLabel,
  IssueList,
  RepositoryOverview,
  RepositoryOverviewList,
  ActionSpec,
  DeviceLogin,
  DeviceLoginResult,
  GitHubAccount,
  GitHubConfig,
  TokenKind,
} from '@bestiaire/connectors';
import {
  GITHUB_LABEL_COLORS as COLORS,
  GITHUB_LANGUAGE_COLORS as LANGUAGES,
} from '../../features/theme/contentColors';
import type { FlushReport, GitHubRead, GitHubWrite, OutboxChoice, OutboxItem } from '../types';
import { BackendError } from './errors';
import { createDemoProjects } from './demoGitHubProjects';
import { demoPullRequests } from './demoGitHubPulls';
import { demoContributorStats } from './demoGitHubStats';

/*
 * GitHub simulé pour le moteur de démonstration (`demo.ts`), mêmes règles que le connecteur du
 * kit (`bestiaire_connectors::github`) et son réglage pour Inkoi (`inkoi_connectors::github`) :
 * les jetons ne reviennent jamais vers l'interface (`hasToken`), un jeton vide garde l'ancien,
 * le test signale les portées manquantes. Aucune requête ne part vers GitHub.
 *
 * La démo propose la connexion par code, que l'application ne montre qu'une fois son
 * application OAuth créée : elle se teste ainsi sans compte.
 *
 * Chargé avec `demo.ts` : n'importe que des types et `errors.ts` (scripts/check-bundle.mjs).
 */

const text = { type: 'string' };
const strings = { type: 'array', items: text };
const issueNumber = { type: 'integer', minimum: 1 };
/** Paramètres des écritures qu'un bouton peut lancer (#21), comme le manifeste du kit. */
const WRITES: Record<string, { title: string; inputSchema: Record<string, unknown> }> = {
  create_issue: {
    title: 'Créer une issue',
    inputSchema: {
      type: 'object',
      required: ['repo', 'title'],
      properties: {
        accountId: text,
        repo: text,
        title: text,
        body: text,
        labels: strings,
        assignees: strings,
      },
    },
  },
  comment_issue: {
    title: 'Commenter une issue',
    inputSchema: {
      type: 'object',
      required: ['repo', 'number', 'body'],
      properties: { accountId: text, repo: text, number: issueNumber, body: text },
    },
  },
};

const action = (id: string): ActionSpec => ({
  id,
  description: '',
  ...(WRITES[id] ?? { title: id, inputSchema: {} }),
});

/** Actions du manifeste (titres inutiles à l'interface). */
export const GITHUB_DEMO_ACTIONS: ActionSpec[] = [
  'test',
  'rate_limit',
  'login_start',
  'login_wait',
  'login_cancel',
  'repositories',
  'issues',
  'issue',
  'issue_meta',
  'create_issue',
  'update_issue',
  'comment_issue',
  'issue_snapshots',
  'repository_overview',
  'pull_request_lists',
  'contributor_stats',
  'projects',
  'account_projects',
  'project_board',
  'move_project_item',
  'add_to_project',
].map(action);

/* ── Dépôt simulé (C3.2) : quelques issues, pour la lecture hors ligne et la file ── */

const REPO = 'camille-demo/carnet';
const LABELS: IssueLabel[] = Object.entries(COLORS).map(([name, color]) => ({
  name,
  color,
  description: null,
}));
const label = (name: keyof typeof COLORS) => LABELS.find((l) => l.name === name)!;
const ME = { login: 'camille-demo', avatarUrl: null };
const ZOE = { login: 'zoe-demo', avatarUrl: null };

export interface DemoIssue {
  issue: Issue;
  body: string;
  comments: IssueComment[];
}

function demoIssues(): Map<number, DemoIssue> {
  const now = Math.floor(Date.now() / 1000);
  const make = (
    number: number,
    title: string,
    labels: IssueLabel[],
    body: string,
    daysAgo: number,
    state: 'open' | 'closed' = 'open',
  ): [number, DemoIssue] => [
    number,
    {
      issue: {
        id: `I_demo${number}`,
        number,
        title,
        state,
        stateReason: state === 'closed' ? 'completed' : null,
        author: number % 2 ? ME : ZOE,
        labels,
        assignees: number % 3 ? [ME] : [],
        comments: 0,
        milestone: null,
        url: `https://github.com/${REPO}/issues/${number}`,
        createdAt: now - daysAgo * 86_400,
        updatedAt: now - daysAgo * 43_200,
        closedAt: state === 'closed' ? now - 3_600 : null,
      },
      body,
      comments: [],
    },
  ];
  return new Map([
    make(
      12,
      'Exporter un carnet en PDF',
      [label('enhancement')],
      'Avec les pages et le papier.',
      1,
    ),
    make(
      11,
      'La recherche ignore les accents',
      [label('bug')],
      'Chercher « ete » ne trouve pas « été ».',
      2,
    ),
    make(10, 'Mode sombre pour l’éditeur', [label('design')], '', 4),
    make(9, 'Guide de démarrage', [label('documentation')], 'Trois pages, avec captures.', 6),
    make(8, 'Plantage à l’ouverture d’un vieux carnet', [label('bug')], '', 9, 'closed'),
    ...generated(now),
  ]);
}

/* Un millier d'issues générées (C3.3), pour la liste virtualisée : mêmes règles, données
   inventées, toujours les mêmes d'un lancement à l'autre. */
const SUBJECTS = [
  'Export PDF',
  'Recherche',
  'Carnet',
  'Synchronisation',
  'Tableau',
  'Chronologie',
  'Journal',
  'Étiquettes',
  'Import Notion',
  'Diagramme',
];
const PROBLEMS = [
  'lenteur à l’ouverture',
  'plantage au démarrage',
  'amélioration demandée',
  'traduction manquante',
  'raccourci clavier',
  'accessibilité au clavier',
  'documentation à compléter',
];
const MILESTONES = ['v1.0', 'v1.1', 'v2.0'];
const LABEL_NAMES = Object.keys(COLORS) as (keyof typeof COLORS)[];

function generated(now: number): [number, DemoIssue][] {
  return Array.from({ length: 1000 }, (_, i): [number, DemoIssue] => {
    const number = 13 + i;
    const title = `${SUBJECTS[(i * 7) % SUBJECTS.length]} : ${PROBLEMS[i % PROBLEMS.length]}`;
    const closed = i % 3 === 2;
    const days = 10 + i * 0.4;
    return [
      number,
      {
        issue: {
          id: `I_demo${number}`,
          number,
          title,
          state: closed ? 'closed' : 'open',
          stateReason: closed ? (i % 9 === 8 ? 'not-planned' : 'completed') : null,
          author: i % 2 ? ME : ZOE,
          labels: i % 4 === 3 ? [] : [label(LABEL_NAMES[i % LABEL_NAMES.length])],
          assignees: i % 5 === 0 ? [] : [i % 2 ? ME : ZOE],
          comments: i % 6,
          // Jalon indépendant de l'état : chaque jalon a des issues ouvertes et fermées.
          milestone: i % 4 === 0 ? null : MILESTONES[Math.floor(i / 3) % MILESTONES.length],
          url: `https://github.com/${REPO}/issues/${number}`,
          createdAt: Math.round(now - days * 86_400 - 86_400),
          updatedAt: Math.round(now - days * 86_400),
          closedAt: closed ? Math.round(now - days * 86_400) : null,
        },
        body: `${title}.`,
        comments: [],
      },
    ];
  });
}

const QUEUED = [
  'create_issue',
  'update_issue',
  'comment_issue',
  'move_project_item',
  'add_to_project',
];
const ISSUE_FIELDS = ['title', 'body', 'state', 'labels', 'assignees'] as const;

/** Valeurs d'une issue dans la forme de `update_issue` (comme `issue_snapshots`). */
function snapshot(entry: DemoIssue): Record<string, unknown> {
  return {
    title: entry.issue.title,
    body: entry.body,
    state: entry.issue.state,
    stateReason: entry.issue.stateReason,
    labels: entry.issue.labels.map((l) => l.name),
    assignees: entry.issue.assignees.map((a) => a.login),
  };
}

/** Comparaison du cœur (`github_offline::comparable`) : listes sans casse ni ordre, textes sans blancs finals. */
function comparable(field: string, value: unknown): string {
  if (field === 'labels' || field === 'assignees')
    return JSON.stringify(
      [...new Set(((value as string[] | undefined) ?? []).map((v) => v.toLowerCase()))].sort(),
    );
  if (typeof value === 'string') return value.replace(/\r\n/g, '\n').trimEnd();
  return JSON.stringify(value ?? '');
}

/** Lectures relues au plus une fois par période, en secondes (`github_offline::MAX_AGE`). */
const MAX_AGE: Record<string, number> = { contributor_stats: 3600 };

/** Clé du cache du cœur (`github_offline::cache_key`) : action et paramètres triés, sans le compte. */
function cacheKey(action: string, input: Record<string, unknown>): string {
  const params = Object.keys(input)
    .filter((k) => k !== 'accountId' && input[k] != null)
    .sort()
    .map((k) => [k, input[k]]);
  return `${action}:${JSON.stringify(params)}`;
}

const WANTED = ['repo', 'read:org', 'project'];

const kindOf = (token: string): TokenKind =>
  token.startsWith('github_pat_')
    ? 'fineGrained'
    : token.startsWith('ghp_')
      ? 'classic'
      : token.startsWith('gho_')
        ? 'oauth'
        : 'unknown';

/** Hôte normalisé comme le kit : sans schéma https, en minuscules, github.com par défaut. */
function normalizeHost(host: string): string {
  const value = host
    .trim()
    .replace(/^https:\/\//i, '')
    .replace(/\/+$/, '')
    .toLowerCase();
  if (!value || value === 'api.github.com' || value === 'www.github.com') return 'github.com';
  return value;
}

/* Vue d'ensemble (C3.7) : le dépôt de démonstration et 199 dépôts générés, toujours les mêmes. */
const OWNERS = ['camille-demo', 'acme-demo', 'zoe-demo', 'atelier-demo'];
const WORDS = [
  'carnet',
  'api',
  'site',
  'outils',
  'agenda',
  'export',
  'theme',
  'cli',
  'sync',
  'docs',
];
const SUFFIXES = ['', '-web', '-core', '-mobile', '-scripts', '-demo', '-v2', '-lab'];

function overview(issues: Map<number, DemoIssue>): RepositoryOverview[] {
  const now = Math.floor(Date.now() / 1000);
  const languages = Object.entries(LANGUAGES);
  const open = [...issues.values()].filter((e) => e.issue.state === 'open').length;
  const make = (i: number, fullName: string, patch: Partial<RepositoryOverview> = {}) => {
    const [owner, name] = fullName.split('/');
    const [language, color] = languages[i % languages.length];
    return {
      fullName,
      name,
      owner,
      description: i % 4 ? `Dépôt ${name} de ${owner}` : null,
      webUrl: `https://github.com/${fullName}`,
      private: i % 3 === 0,
      fork: i % 9 === 4,
      archived: i % 17 === 7,
      language: i % 11 === 10 ? null : language,
      languageColor: i % 11 === 10 ? null : color,
      stars: (i * 37) % 250,
      openIssues: (i * 7) % 23,
      openPullRequests: (i * 3) % 6,
      pushedAt: now - i * 5_400,
      updatedAt: now - i * 5_000,
      ...patch,
    };
  };
  const items: RepositoryOverview[] = [
    make(0, REPO, {
      description: 'Carnet de notes de démonstration',
      private: false,
      openIssues: open,
      openPullRequests: 3,
      stars: 128,
    }),
  ];
  for (let i = 1; items.length < 200 && i < 1000; i++) {
    const name = `${WORDS[i % WORDS.length]}${SUFFIXES[Math.floor(i / WORDS.length) % SUFFIXES.length]}`;
    // 80 noms par propriétaire : 320 dépôts possibles, toujours distincts.
    const owner = OWNERS[Math.floor(i / (WORDS.length * SUFFIXES.length)) % OWNERS.length];
    const fullName = `${owner}/${name}`;
    if (!items.some((r) => r.fullName === fullName)) items.push(make(i, fullName));
  }
  return items;
}

const hostName = (host: string) => host.replace(/^[a-z]+:\/\//i, '');

export function createDemoGitHub(wait: (ms: number) => Promise<unknown>) {
  let accounts: GitHubAccount[] = [];
  // Nature du jeton « au trousseau » de chaque compte : seule elle compte en démo.
  const kinds = new Map<string, TokenKind>();
  const flows = new Map<string, { host: string; name: string; cancelled: boolean }>();
  let nextFlow = 1;
  const issues = demoIssues();
  const projects = createDemoProjects(issues, REPO);
  // Hors ligne (C3.2) : réponses gardées et modifications en attente, comme `inkoi_core::offline`.
  const cache = new Map<string, { value: unknown; fetchedAt: string }>();
  /** Dépôts dont les statistiques sont « calculées » (le premier appel répond 202). */
  const computedStats = new Set<string>();
  let outbox: OutboxItem[] = [];
  let nextItem = 1;
  // Le navigateur dit s'il a le réseau : les captures le coupent avec `context.setOffline`.
  const online = () => typeof navigator === 'undefined' || navigator.onLine !== false;
  const offlineError = () => new BackendError('network', 'github.com');
  const issueOf = (input: Record<string, unknown>) => {
    const entry = issues.get(Number(input.number));
    if (!entry) throw new BackendError('connectorIssueNotFound', `${REPO}#${String(input.number)}`);
    return entry;
  };

  const shown = (): GitHubConfig => ({
    accounts: accounts.map((a) => ({
      ...a,
      auth: a.auth.type === 'none' ? a.auth : { ...a.auth, token: '', hasToken: kinds.has(a.id) },
    })),
  });

  function setConfig(input: GitHubConfig): GitHubConfig {
    const next = (input.accounts ?? []).map((account, index): GitHubAccount => {
      const host = normalizeHost(account.host);
      const id = account.id.trim() || `${hostName(host)}-${index}`;
      const auth = account.auth;
      if (auth.type === 'none') kinds.delete(id);
      else if (auth.token) kinds.set(id, auth.type === 'oauth' ? 'oauth' : kindOf(auth.token));
      else if (!kinds.has(id)) throw new BackendError('invalidInput', 'token');
      return {
        ...account,
        id,
        host,
        name: account.name.trim() || hostName(host),
        auth: auth.type === 'none' ? auth : { ...auth, token: '' },
      };
    });
    const ids = new Set(next.map((a) => a.id));
    if (ids.size !== next.length) throw new BackendError('connectorDuplicateSite');
    for (const id of [...kinds.keys()]) if (!ids.has(id)) kinds.delete(id);
    accounts = next;
    return shown();
  }

  function check(account: GitHubAccount): AccountCheck {
    const kind = account.auth.type === 'none' ? 'unknown' : (kinds.get(account.id) ?? 'unknown');
    const anonymous = account.auth.type === 'none';
    // Un jeton classique de démo n'a pas `project` : l'avertissement se voit.
    const scopes =
      kind === 'fineGrained'
        ? null
        : kind === 'classic'
          ? ['repo', 'read:org']
          : anonymous
            ? []
            : WANTED;
    return {
      login: anonymous ? '' : (account.login ?? 'camille-demo'),
      name: anonymous ? null : 'Camille Martin',
      avatarUrl: null,
      email: null,
      tokenKind: kind,
      scopes,
      missingScopes: scopes && !anonymous ? WANTED.filter((s) => !scopes.includes(s)) : [],
      rateLimit: {
        limit: anonymous ? 60 : 5000,
        remaining: anonymous ? 57 : 4987,
        used: anonymous ? 3 : 13,
        reset: Math.floor(Date.now() / 1000) + 3600,
        resource: 'core',
      },
    };
  }

  const account = (id: unknown) => {
    const found = typeof id === 'string' && id ? accounts.find((a) => a.id === id) : accounts[0];
    if (!found) throw new BackendError('connectorNoSite', 'github');
    return found;
  };

  async function invoke(name: string, input: Record<string, unknown>): Promise<unknown> {
    switch (name) {
      case 'test': {
        const found = account(input.accountId);
        const result = check(found);
        // Comme le cœur : l'identifiant GitHub lu au test est gardé.
        if (result.login && !found.login) found.login = result.login;
        return result;
      }
      case 'login_start': {
        const flowId = `login-${nextFlow++}`;
        flows.set(flowId, {
          host: normalizeHost(String(input.host ?? '')),
          name: String(input.name ?? ''),
          cancelled: false,
        });
        const login: DeviceLogin = {
          flowId,
          userCode: 'WDJB-MJHT',
          verificationUri: 'https://github.com/login/device',
          expiresIn: 900,
          interval: 5,
        };
        return login;
      }
      case 'login_wait': {
        const flow = flows.get(String(input.flowId));
        if (!flow) throw new BackendError('invalidInput', 'flowId');
        // Le temps d'« entrer le code » sur GitHub ; une annulation l'interrompt.
        for (let i = 0; i < 30 && !flow.cancelled; i++) await wait(100);
        flows.delete(String(input.flowId));
        if (flow.cancelled) throw new BackendError('cancelled');
        const login = 'camille-demo';
        const id = `${hostName(flow.host)}-${login}`;
        const added: GitHubAccount = {
          id,
          name: flow.name.trim() || hostName(flow.host),
          host: flow.host,
          login,
          auth: { type: 'oauth', token: '', scopes: WANTED },
        };
        kinds.set(id, 'oauth');
        accounts = [...accounts.filter((a) => a.id !== id), added];
        const result: DeviceLoginResult = {
          account: shown().accounts.find((a) => a.id === id)!,
          check: check(added),
        };
        return result;
      }
      case 'login_cancel': {
        const flow = flows.get(String(input.flowId));
        if (flow) flow.cancelled = true;
        return null;
      }
      case 'issues': {
        account(input.accountId);
        // Comme la recherche de GitHub (kit) : filtres, plus récentes d'abord, 50 par défaut,
        // 1 000 au plus (`limit`).
        const state = String(input.state ?? 'open');
        const labels = ((input.labels as string[] | undefined) ?? []).map((l) => l.toLowerCase());
        const assignee = typeof input.assignee === 'string' ? input.assignee.toLowerCase() : null;
        const milestone = typeof input.milestone === 'string' ? input.milestone : null;
        const words = String(input.search ?? '')
          .toLowerCase()
          .split(/\s+/)
          .filter(Boolean);
        const matching = [...issues.values()]
          .filter(({ issue, body }) => {
            if (state !== 'all' && issue.state !== state) return false;
            const names = issue.labels.map((l) => l.name.toLowerCase());
            if (!labels.every((l) => names.includes(l))) return false;
            if (assignee && !issue.assignees.some((a) => a.login.toLowerCase() === assignee))
              return false;
            if (milestone && issue.milestone !== milestone) return false;
            const text = `${issue.title} ${body}`.toLowerCase();
            return words.every((w) => text.includes(w));
          })
          .map((e) => e.issue)
          .sort((a, b) => b.updatedAt - a.updatedAt);
        const limit = Math.min(1000, Math.max(1, Number(input.limit ?? 50) || 50));
        const list: IssueList = {
          items: matching.slice(0, limit),
          total: matching.length,
          viewer: ME.login,
        };
        return list;
      }
      case 'contributor_stats': {
        const found = account(input.accountId);
        const repo = String(input.repo ?? '');
        if (!/^[\w.-]+\/[\w.-]+$/.test(repo)) throw new BackendError('invalidInput', 'repo');
        const login =
          typeof input.login === 'string' && input.login ? input.login : found.login || ME.login;
        if (!/^[A-Za-z0-9-]+$/.test(login)) throw new BackendError('invalidInput', 'login');
        const weeks = Math.min(52, Math.max(1, Number(input.weeks) || 12));
        // Comme GitHub : le premier appel pour un dépôt répond « en cours de calcul » (202).
        const computing = !computedStats.has(repo);
        computedStats.add(repo);
        return demoContributorStats(repo, login, weeks, computing);
      }
      case 'pull_request_lists': {
        const found = account(input.accountId);
        const owners = (Array.isArray(input.owners) ? input.owners : [])
          .filter((o): o is string => typeof o === 'string' && /^[A-Za-z0-9-]+$/.test(o))
          .slice(0, 5);
        return demoPullRequests(owners, found.login || ME.login, LABELS);
      }
      case 'repository_overview': {
        account(input.accountId);
        const limit = Math.min(Math.max(Number(input.limit) || 300, 1), 1000);
        const items = overview(issues);
        return {
          items: items.slice(0, limit),
          total: items.length,
          truncated: items.length > limit,
        } satisfies RepositoryOverviewList;
      }
      case 'repositories': {
        account(input.accountId);
        const repo = (fullName: string, description: string, pushedDaysAgo: number) => {
          const [owner, name] = fullName.split('/');
          return {
            fullName,
            name,
            owner,
            description,
            httpsUrl: `https://github.com/${fullName}.git`,
            sshUrl: null,
            webUrl: `https://github.com/${fullName}`,
            private: false,
            fork: false,
            archived: false,
            defaultBranch: 'main',
            language: 'TypeScript',
            pushedAt: Math.floor(Date.now() / 1000) - pushedDaysAgo * 86_400,
          };
        };
        return {
          items: [
            repo(REPO, 'Carnet de notes de démonstration', 1),
            repo('camille-demo/site', 'Site personnel', 12),
            repo('camille-demo/recettes', 'Livre de recettes', 40),
          ],
          truncated: false,
        };
      }
      case 'issue': {
        account(input.accountId);
        const entry = issueOf(input);
        const detail: IssueDetail = {
          issue: entry.issue,
          body: entry.body,
          comments: entry.comments,
          linkedPullRequests: [],
          projects: [],
          projectsError: null,
        };
        return detail;
      }
      case 'issue_meta':
        account(input.accountId);
        return { labels: LABELS, assignees: [ME, ZOE], viewer: ME.login };
      case 'issue_snapshots': {
        account(input.accountId);
        const found: Record<string, unknown> = {};
        for (const n of (input.numbers as number[]) ?? []) {
          const entry = issues.get(n);
          if (entry) found[String(n)] = snapshot(entry);
        }
        return found;
      }
      case 'create_issue': {
        account(input.accountId);
        const number = Math.max(...issues.keys()) + 1;
        const [, entry] = [...demoIssues()][0];
        const created: DemoIssue = {
          issue: {
            ...entry.issue,
            id: `I_demo${number}`,
            number,
            title: String(input.title ?? ''),
            labels: [],
            assignees: [],
            url: `https://github.com/${REPO}/issues/${number}`,
          },
          body: String(input.body ?? ''),
          comments: [],
        };
        issues.set(number, created);
        return created.issue;
      }
      case 'update_issue': {
        account(input.accountId);
        const entry = issueOf(input);
        const now = Math.floor(Date.now() / 1000);
        if (typeof input.title === 'string') entry.issue.title = input.title;
        if (typeof input.body === 'string') entry.body = input.body;
        if (input.state === 'open' || input.state === 'closed') {
          entry.issue.state = input.state;
          entry.issue.closedAt = input.state === 'closed' ? now : null;
        }
        if (Array.isArray(input.labels))
          entry.issue.labels = LABELS.filter((l) => (input.labels as string[]).includes(l.name));
        if (Array.isArray(input.assignees))
          entry.issue.assignees = [ME, ZOE].filter((u) =>
            (input.assignees as string[]).includes(u.login),
          );
        entry.issue.updatedAt = now;
        return entry.issue;
      }
      case 'comment_issue': {
        account(input.accountId);
        const entry = issueOf(input);
        const comment: IssueComment = {
          id: `IC_demo${entry.comments.length + 1}`,
          author: ME,
          body: String(input.body ?? ''),
          url: `${entry.issue.url}#issuecomment-${entry.comments.length + 1}`,
          createdAt: Math.floor(Date.now() / 1000),
        };
        entry.comments.push(comment);
        entry.issue.comments = entry.comments.length;
        return comment;
      }
      default: {
        account(input.accountId);
        const value = projects.invoke(name, input);
        if (value === undefined) throw new BackendError('connectorActionNotFound', name);
        return value;
      }
    }
  }

  const accountId = (input: Record<string, unknown>) =>
    typeof input.accountId === 'string' && input.accountId ? input.accountId : accounts[0]?.id;

  async function read<T>(name: string, input: Record<string, unknown>): Promise<GitHubRead<T>> {
    const key = `${accountId(input) ?? ''}|${cacheKey(name, input)}`;
    // Comme le cœur (`github_offline::fresh_enough`) : statistiques relues au plus une fois par heure.
    const kept = cache.get(key);
    if (
      kept &&
      MAX_AGE[name] &&
      Date.now() - Date.parse(kept.fetchedAt) < MAX_AGE[name] * 1000 &&
      (kept.value as { computing?: boolean }).computing !== true
    )
      return { value: structuredClone(kept.value) as T, fetchedAt: kept.fetchedAt, offline: false };
    if (online()) {
      const value = (await invoke(name, input)) as T;
      const fetchedAt = new Date().toISOString();
      cache.set(key, { value: structuredClone(value), fetchedAt });
      return { value, fetchedAt, offline: false };
    }
    if (!kept) throw offlineError();
    return { value: structuredClone(kept.value) as T, fetchedAt: kept.fetchedAt, offline: true };
  }

  async function write<T>(
    name: string,
    input: Record<string, unknown>,
    base?: unknown,
  ): Promise<GitHubWrite<T>> {
    if (online()) return { value: (await invoke(name, input)) as T, queued: null };
    const id = accountId(input);
    if (!QUEUED.includes(name) || !id) throw offlineError();
    const now = new Date().toISOString();
    const item: OutboxItem = {
      id: nextItem++,
      connector: 'github',
      account: id,
      action: name,
      input: structuredClone(input),
      base: base === undefined ? null : structuredClone(base),
      status: 'pending',
      attempts: 0,
      error: null,
      server: null,
      createdAt: now,
      updatedAt: now,
    };
    outbox.push(item);
    return { value: null, queued: structuredClone(item) };
  }

  /** Rejeu, même règle que `inkoi_connectors::github_offline::replay`. */
  async function flush(): Promise<FlushReport> {
    const pending = outbox.filter((i) => i.status === 'pending');
    const report: FlushReport = { sent: 0, conflicts: 0, failed: 0, remaining: 0, offline: false };
    if (!online()) return { ...report, offline: true, remaining: pending.length };
    const mark = (item: OutboxItem, patch: Partial<OutboxItem>) =>
      Object.assign(item, patch, {
        attempts: item.attempts + 1,
        updatedAt: new Date().toISOString(),
      });
    for (const item of pending) {
      const input = item.input as Record<string, unknown>;
      try {
        if (item.action !== 'update_issue') {
          await invoke(item.action, input);
          outbox = outbox.filter((i) => i !== item);
          report.sent++;
          continue;
        }
        const server = snapshot(issueOf(input));
        const base = (item.base ?? {}) as Record<string, unknown>;
        const send: Record<string, unknown> = {};
        const conflicts: Record<string, unknown> = {};
        const theirs: Record<string, unknown> = {};
        for (const field of ISSUE_FIELDS) {
          if (!(field in input)) continue;
          const now = comparable(field, server[field]);
          if (comparable(field, input[field]) === now) continue;
          if (!(field in base) || comparable(field, base[field]) === now)
            send[field] = input[field];
          else {
            conflicts[field] = input[field];
            theirs[field] = server[field];
          }
        }
        if ('stateReason' in input && 'state' in send) send.stateReason = input.stateReason;
        const keys = { accountId: input.accountId, repo: input.repo, number: input.number };
        if (Object.keys(send).length) await invoke('update_issue', { ...keys, ...send });
        if (Object.keys(conflicts).length) {
          mark(item, { input: { ...keys, ...conflicts }, status: 'conflict', server: theirs });
          report.conflicts++;
        } else {
          outbox = outbox.filter((i) => i !== item);
          report.sent++;
        }
      } catch (e) {
        const error = e instanceof BackendError ? { code: e.code, subject: e.subject } : null;
        mark(item, { status: 'failed', error });
        report.failed++;
      }
    }
    return report;
  }

  function resolve(id: number, choice: OutboxChoice) {
    const item = outbox.find((i) => i.id === id);
    if (!item) return;
    if (choice === 'discard') outbox = outbox.filter((i) => i !== item);
    else
      Object.assign(item, {
        status: 'pending',
        error: null,
        // Appliquer quand même : les valeurs du serveur deviennent la base.
        base:
          choice === 'force' ? { ...(item.base as object), ...(item.server as object) } : item.base,
        server: null,
        updatedAt: new Date().toISOString(),
      });
  }

  return {
    config: shown,
    setConfig,
    invoke,
    read,
    write,
    outbox: () => structuredClone(outbox),
    flush,
    resolve,
  };
}
