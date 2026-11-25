import { describe, expect, it } from 'vitest';
import type { AccountCheck, GitHubAccount } from './github';
import { hostName, isDotcom, newTokenUrl, scopeStatus, webUrl } from './github';
import type {
  ProjectBoard,
  ProjectSummary,
  ContributorStats,
  PullRequestLists,
  RepositoryOverviewList,
} from '@bestiaire/connectors';
import { moveInput } from '@/features/github/projectsModel';
import { createDemoGitHub } from './backend/demoGitHub';

const check = (patch: Partial<AccountCheck>): AccountCheck => ({
  login: 'moi',
  name: null,
  avatarUrl: null,
  email: null,
  tokenKind: 'classic',
  scopes: ['repo', 'read:org', 'project'],
  missingScopes: [],
  rateLimit: null,
  ...patch,
});

describe('comptes GitHub', () => {
  it('adresse de création d’un jeton, portées pré-remplies, GHES compris', () => {
    expect(newTokenUrl('github.com')).toBe(
      'https://github.com/settings/tokens/new?scopes=repo%2Cread%3Aorg%2Cproject&description=Inkoi',
    );
    expect(newTokenUrl('ghes.interne')).toMatch(
      /^https:\/\/ghes\.interne\/settings\/tokens\/new\?/,
    );
    expect(webUrl('http://ghes.local:8080/')).toBe('http://ghes.local:8080');
    expect(webUrl('')).toBe('https://github.com');
    expect(hostName('http://ghes.local:8080')).toBe('ghes.local:8080');
    expect(isDotcom('API.github.com')).toBe(true);
    expect(isDotcom('ghes.interne')).toBe(false);
  });

  it('portées : manquantes, illisibles (granularité fine), lecture anonyme', () => {
    expect(scopeStatus(check({}))).toEqual({ kind: 'ok' });
    expect(scopeStatus(check({ missingScopes: ['project'] }))).toEqual({
      kind: 'missing',
      scopes: ['project'],
    });
    expect(scopeStatus(check({ tokenKind: 'fineGrained', scopes: null }))).toEqual({
      kind: 'unknown',
    });
    const anonymous = { auth: { type: 'none' } } as GitHubAccount;
    expect(scopeStatus(check({ scopes: [] }), anonymous)).toEqual({ kind: 'anonymous' });
  });
});

describe('GitHub de la démo, mêmes règles que le cœur', () => {
  const instant = () => Promise.resolve();

  it('le jeton ne revient jamais ; vide, il garde l’ancien ; le test signale les portées', async () => {
    const github = createDemoGitHub(instant);
    const shown = github.setConfig({
      accounts: [
        { id: '', name: '', host: 'https://GitHub.com/', auth: { type: 'pat', token: 'ghp_x' } },
      ],
    });
    const [account] = shown.accounts;
    expect(account).toMatchObject({ id: 'github.com-0', name: 'github.com', host: 'github.com' });
    expect(account.auth).toEqual({ type: 'pat', token: '', hasToken: true });
    // Renommé sans ressaisir le jeton : il est gardé.
    github.setConfig({ accounts: [{ ...account, name: 'Perso' }] });
    const result = (await github.invoke('test', { accountId: account.id })) as AccountCheck;
    expect(result.missingScopes).toEqual(['project']);
    expect(() =>
      github.setConfig({
        accounts: [{ id: 'neuf', name: '', host: 'github.com', auth: { type: 'pat', token: '' } }],
      }),
    ).toThrow();
  });

  it('connexion par code : le compte est ajouté sans jeton visible ; annulable', async () => {
    const github = createDemoGitHub(instant);
    const start = (await github.invoke('login_start', { host: 'github.com' })) as {
      flowId: string;
    };
    await github.invoke('login_wait', { flowId: start.flowId });
    const [account] = github.config().accounts;
    expect(account).toMatchObject({ login: 'camille-demo', auth: { type: 'oauth', token: '' } });
    const again = (await github.invoke('login_start', {})) as { flowId: string };
    await github.invoke('login_cancel', { flowId: again.flowId });
    await expect(github.invoke('login_wait', { flowId: again.flowId })).rejects.toMatchObject({
      code: 'cancelled',
    });
  });
});

describe('GitHub de la démo hors ligne (C3.2), même règle que le cœur', () => {
  const setOnline = (value: boolean) =>
    Object.defineProperty(navigator, 'onLine', { value, configurable: true });

  it('lecture du cache, file, rejeu : le serveur gagne, le reste part', async () => {
    const github = createDemoGitHub(() => Promise.resolve());
    github.setConfig({
      accounts: [
        { id: 'moi', name: '', host: 'github.com', auth: { type: 'pat', token: 'gho_x' } },
      ],
    });
    const repo = 'camille-demo/carnet';
    setOnline(true);
    try {
      const first = await github.read('issue', { repo, number: 12 });
      expect(first.offline).toBe(false);
      setOnline(false);
      const cached = await github.read('issue', { number: 12, repo });
      expect(cached).toMatchObject({ offline: true, fetchedAt: first.fetchedAt });
      await expect(github.read('issue', { repo, number: 11 })).rejects.toMatchObject({
        code: 'network',
      });
      const base = { title: 'Exporter un carnet en PDF', labels: ['enhancement'] };
      const queued = await github.write(
        'update_issue',
        { repo, number: 12, title: 'PDF et PNG', labels: ['enhancement', 'design'] },
        base,
      );
      expect(queued.queued?.status).toBe('pending');
      expect(await github.flush()).toMatchObject({ offline: true, remaining: 1 });
      // Un collègue renomme l'issue pendant ce temps.
      setOnline(true);
      await github.invoke('update_issue', { repo, number: 12, title: 'Export PDF' });
      expect(await github.flush()).toMatchObject({ sent: 0, conflicts: 1, failed: 0 });
      const [item] = github.outbox();
      expect(item).toMatchObject({
        status: 'conflict',
        input: { title: 'PDF et PNG' },
        server: { title: 'Export PDF' },
      });
      // Les étiquettes (intactes sur le serveur) sont parties.
      const detail = (await github.invoke('issue', { repo, number: 12 })) as {
        issue: { title: string; labels: { name: string }[] };
      };
      expect(detail.issue.title).toBe('Export PDF');
      expect(detail.issue.labels.map((l) => l.name)).toEqual(['enhancement', 'design']);
      // Appliquer quand même.
      github.resolve(item.id, 'force');
      expect(await github.flush()).toMatchObject({ sent: 1, conflicts: 0 });
      expect(github.outbox()).toEqual([]);
    } finally {
      setOnline(true);
    }
  });
});

describe('Issues de la démo (C3.3), comme la recherche du kit', () => {
  it('1 000 au plus, plus récentes d’abord, filtres cumulés', async () => {
    const github = createDemoGitHub(() => Promise.resolve());
    github.setConfig({
      accounts: [
        { id: 'moi', name: '', host: 'github.com', auth: { type: 'pat', token: 'gho_x' } },
      ],
    });
    type List = {
      items: { number: number; updatedAt: number; milestone: string | null }[];
      total: number;
    };
    const repo = 'camille-demo/carnet';
    const all = (await github.invoke('issues', { repo, state: 'all', limit: 1000 })) as List;
    expect(all.items).toHaveLength(1000);
    expect(all.total).toBeGreaterThan(1000);
    expect(all.items[0].updatedAt).toBeGreaterThanOrEqual(all.items[999].updatedAt);
    // Sans limite : 50, comme le kit.
    expect(((await github.invoke('issues', { repo })) as List).items).toHaveLength(50);
    const filtered = (await github.invoke('issues', {
      repo,
      state: 'all',
      labels: ['documentation'],
      assignee: 'zoe-demo',
      milestone: 'v1.1',
      limit: 1000,
    })) as List;
    expect(filtered.items.length).toBeGreaterThan(0);
    expect(filtered.items.every((i) => i.milestone === 'v1.1')).toBe(true);
    const searched = (await github.invoke('issues', { repo, search: 'accents' })) as List;
    expect(searched.items.map((i) => i.number)).toEqual([11]);
  });
});

describe('Projects de la démo (C3.5), mêmes formes que le kit', () => {
  it('projets du compte et du dépôt, tableau, déplacement par itération, ajout', async () => {
    const github = createDemoGitHub(() => Promise.resolve());
    github.setConfig({
      accounts: [
        { id: 'moi', name: '', host: 'github.com', auth: { type: 'pat', token: 'gho_x' } },
      ],
    });
    const mine = (await github.invoke('account_projects', {})) as ProjectSummary[];
    expect(mine.map((p) => [p.id, p.closed])).toEqual([
      ['PVT_carnet', false],
      ['PVT_acme', false],
      ['PVT_old', true],
    ]);
    const ofRepo = (await github.invoke('projects', {
      repo: 'camille-demo/carnet',
    })) as ProjectSummary[];
    expect(ofRepo.map((p) => p.linked)).toEqual([true]);

    const read = async () =>
      (await github.invoke('project_board', { projectId: 'PVT_carnet' })) as ProjectBoard;
    const board = await read();
    expect(board.views.map((v) => v.layout)).toEqual(['board', 'board', 'table']);
    expect(board.items.length).toBeGreaterThan(20);
    const item = board.items.find((i) => i.kind === 'issue')!;
    await github.invoke('move_project_item', {
      ...moveInput(board, item.id, 'PVTIF_sprint', 'it_12'),
    });
    const moved = (await read()).items.find((i) => i.id === item.id)!;
    expect(moved.values.PVTIF_sprint).toBe('it_12');
    expect(moved.iteration).toBe('Sprint 12');

    const added = (await github.invoke('add_to_project', {
      projectId: 'PVT_acme',
      contentId: 'I_demo11',
    })) as { itemId: string };
    const again = (await github.invoke('add_to_project', {
      projectId: 'PVT_acme',
      contentId: 'I_demo11',
    })) as { itemId: string };
    expect(again.itemId).toBe(added.itemId);
    const acme = (await github.invoke('project_board', { projectId: 'PVT_acme' })) as ProjectBoard;
    expect(acme.items.some((i) => i.number === 11)).toBe(true);
  });
});

describe('Dépôts de la démo (C3.7), comme repository_overview du kit', () => {
  it('200 dépôts distincts, plus récents d’abord, limite respectée', async () => {
    const github = createDemoGitHub(() => Promise.resolve());
    github.setConfig({
      accounts: [
        { id: 'moi', name: '', host: 'github.com', auth: { type: 'pat', token: 'gho_x' } },
      ],
    });
    const all = (await github.invoke('repository_overview', {
      limit: 1000,
    })) as RepositoryOverviewList;
    expect(all.items).toHaveLength(200);
    expect(new Set(all.items.map((r) => r.fullName)).size).toBe(200);
    expect(all.items[0].fullName).toBe('camille-demo/carnet');
    expect(all.items[0].pushedAt!).toBeGreaterThanOrEqual(all.items[199].pushedAt!);
    const some = (await github.invoke('repository_overview', {
      limit: 50,
    })) as RepositoryOverviewList;
    expect(some).toMatchObject({ total: 200, truncated: true });
    expect(some.items).toHaveLength(50);
  });
});

describe('Pull requests de la démo (C3.8), comme pull_request_lists du kit', () => {
  it('quatre listes, dépôts suivis seulement si demandés, cinq propriétaires au plus (les suivants ignorés)', async () => {
    const github = createDemoGitHub(() => Promise.resolve());
    github.setConfig({
      accounts: [
        { id: 'moi', name: '', host: 'github.com', auth: { type: 'pat', token: 'gho_x' } },
      ],
    });
    const lists = (await github.invoke('pull_request_lists', {
      owners: ['acme-demo'],
    })) as PullRequestLists;
    expect(lists.authored.length).toBeGreaterThan(0);
    expect(lists.reviewRequested.length).toBeGreaterThan(0);
    expect(lists.watched.every((pr) => pr.repo.startsWith('acme-demo/'))).toBe(true);
    expect(lists.totals.watched).toBe(lists.watched.length);
    const none = (await github.invoke('pull_request_lists', { owners: [] })) as PullRequestLists;
    expect(none.watched).toEqual([]);
    // Comme le kit : au-delà de cinq, les propriétaires suivants sont ignorés.
    const many = (await github.invoke('pull_request_lists', {
      owners: ['a', 'b', 'c', 'd', 'e', 'f'],
    })) as PullRequestLists;
    expect(many.watched.some((pr) => pr.repo.startsWith('f/'))).toBe(false);
  });
});

describe('Statistiques de la démo (C3.9), comme contributor_stats du kit', () => {
  it('calcul en cours au premier appel, puis semaines ; relues au plus une fois par heure', async () => {
    const github = createDemoGitHub(() => Promise.resolve());
    github.setConfig({
      accounts: [
        { id: 'moi', name: '', host: 'github.com', auth: { type: 'pat', token: 'gho_x' } },
      ],
    });
    const input = { repo: 'camille-demo/carnet', weeks: 12 };
    const first = await github.read<ContributorStats>('contributor_stats', input);
    expect(first.value.computing).toBe(true);
    expect(first.value.counts.pullsOpened).toBeGreaterThan(0);
    const ready = await github.read<ContributorStats>('contributor_stats', input);
    expect(ready.value.computing).toBe(false);
    expect(ready.value.weeks).toHaveLength(12);
    expect(ready.value.commits).toBe(ready.value.weeks.reduce((n, w) => n + w.commits, 0));
    // Dans l'heure : la même réponse, sans nouveau calcul.
    const again = await github.read<ContributorStats>('contributor_stats', input);
    expect(again.fetchedAt).toBe(ready.fetchedAt);
    await expect(github.invoke('contributor_stats', { repo: 'pas un dépôt' })).rejects.toBeTruthy();
  });
});
