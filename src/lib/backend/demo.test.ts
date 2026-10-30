// @vitest-environment node
// fflate sous Node (un seul royaume pour `Uint8Array`, voir archive.test.ts) ; aucun test ici ne
// touche au DOM.
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { zipSync, type Zippable } from 'fflate';
import { describe, expect, it } from 'vitest';
import { createDemoBackend, DEMO_ISSUES, DEMO_PAGES, simulateAnswer } from './demo';

/** Export Notion fictif du dépôt (le même que les tests du cœur Rust), en ZIP. */
function notionExport(dir: string, prefix = '', files: Zippable = {}): Zippable {
  for (const name of readdirSync(dir).sort()) {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) notionExport(path, `${prefix}${name}/`, files);
    else files[`${prefix}${name}`] = readFileSync(path);
  }
  return files;
}

describe('moteur de démonstration', () => {
  it('pages en mémoire : création, déplacement, suppression en cascade', async () => {
    const demo = createDemoBackend();
    const folder = await demo.createPage({ parentId: null, title: 'Dossier', kind: 'folder' });
    const child = await demo.createPage({ parentId: folder.id, title: 'Note', kind: 'document' });
    expect((await demo.listPages()).map((p) => p.title)).toEqual(['Dossier', 'Note']);
    // Une page ne va pas dans sa propre descendance.
    await expect(demo.updatePage(folder.id, { parentId: child.id })).rejects.toMatchObject({
      code: 'invalidParent',
    });
    await demo.deletePage(folder.id);
    expect(await demo.listPages()).toEqual([]);
    await expect(demo.getPage(child.id)).rejects.toMatchObject({ code: 'pageNotFound' });
  });

  it('la clé d’IA n’est jamais rendue, seulement `hasKey`', async () => {
    const demo = createDemoBackend();
    expect(await demo.getSetting('ai.provider')).toBeNull();
    await demo.setSetting('ai.provider', { provider: 'anthropic', model: 'm', apiKey: 'sk-ant-x' });
    expect(await demo.getSetting('ai.provider')).toEqual({
      provider: 'anthropic',
      model: 'm',
      hasKey: true,
    });
    await demo.setSetting('ai.provider', { provider: 'anthropic', model: 'm', apiKey: '' });
    expect(await demo.getSetting('ai.provider')).toMatchObject({ hasKey: false });
  });

  it('IA simulée en flux, et interrompue', async () => {
    const demo = createDemoBackend();
    await demo.setSetting('ai.provider', {
      provider: 'local',
      endpoint: 'http://localhost:1234/v1',
    });
    let streamed = '';
    const done = await demo.aiComplete(
      { opId: 'a', prompt: 'Résume le texte suivant.\n\n---\nUn. Deux. Trois. Quatre.' },
      (chunk) => (streamed += chunk),
    );
    expect(done).toEqual({ text: '• Un\n• Deux\n• Trois', cancelled: false });
    expect(streamed).toBe(done.text);

    const running = demo.aiComplete(
      { opId: 'b', prompt: 'Améliore.\n\n---\nbonjour tout le monde' },
      () => {
        void demo.aiCancel('b');
      },
    );
    expect(await running).toMatchObject({ cancelled: true });
  });

  it('sans clé, un fournisseur à clé refuse la demande', async () => {
    const demo = createDemoBackend();
    await demo.setSetting('ai.provider', { provider: 'openai' });
    await expect(demo.aiComplete({ opId: 'c', prompt: 'x' }, () => {})).rejects.toMatchObject({
      code: 'aiKeyMissing',
      subject: 'OpenAI',
    });
  });

  it('réponses simulées selon l’action', () => {
    expect(simulateAnswer({ prompt: 'Traduis en anglais.\n\n---\nBonjour' })).toContain('Bonjour');
    expect(
      simulateAnswer({ prompt: 'Extrais les tâches.\n\n---\nAppeler Léa. Envoyer le devis.' }),
    ).toBe('- Appeler Léa\n- Envoyer le devis');
    expect(simulateAnswer({ prompt: 'Améliore.\n\n---\nil pleut' })).toBe('Il pleut.');
  });

  it('Jira simulé : tickets, mes tickets, tableau, connecteur désactivé', async () => {
    const demo = createDemoBackend();
    const issue = await demo.invokeConnector<{ key: string }>('jira', 'resolve', {
      reference: 'acme-102',
    });
    expect(issue.key).toBe('ACME-102');
    const mine = await demo.invokeConnector<{ issues: { assignee: { name: string } | null }[] }>(
      'jira',
      'query',
      { jql: 'assignee = currentUser() AND statusCategory != Done' },
    );
    expect(mine.issues.length).toBeGreaterThan(0);
    expect(mine.issues.every((i) => i.assignee?.name === 'Camille Martin')).toBe(true);
    const board = await demo.invokeConnector<{ columns: { issues: unknown[] }[] }>(
      'jira',
      'board',
      {
        boardId: 1,
      },
    );
    expect(board.columns.flatMap((c) => c.issues)).toHaveLength(DEMO_ISSUES.length);
    await demo.setConnectorEnabled('jira', false);
    await expect(demo.invokeConnector('jira', 'search', { query: 'x' })).rejects.toMatchObject({
      code: 'connectorDisabled',
    });
  });

  it('Confluence simulé : pages favorites et suivies, adresse collée, jeton jamais rendu', async () => {
    const demo = createDemoBackend();
    type List = { pages: { id: string; favourite?: boolean }[] };
    const favourites = await demo.invokeConnector<List>('confluence', 'favourites', {});
    const watched = await demo.invokeConnector<List>('confluence', 'watched', {});
    expect(favourites.pages.map((p) => p.id)).toEqual(
      DEMO_PAGES.filter((p) => p.favourite).map((p) => p.id),
    );
    expect(watched.pages.length).toBeGreaterThan(0);
    // Les drapeaux internes de la démo ne sortent pas.
    expect(favourites.pages[0]).not.toHaveProperty('favourite');
    const page = await demo.invokeConnector<{ title: string }>('confluence', 'resolve', {
      reference: 'https://acme.atlassian.net/wiki/spaces/ENG/pages/104/Procedure',
    });
    expect(page.title).toBe('Procédure de mise en production');
    await expect(
      demo.invokeConnector('confluence', 'resolve', { reference: 'https://x/pages/9' }),
    ).rejects.toMatchObject({ code: 'connectorFailed' });

    const saved = await demo.setConnectorConfig<{ sites: Record<string, unknown>[] }>(
      'confluence',
      {
        sites: [
          {
            id: 'x',
            name: 'X',
            baseUrl: 'https://x.atlassian.net',
            deployment: 'cloud',
            auth: { type: 'basic', username: 'moi', token: 'secret' },
          },
        ],
      },
    );
    expect(saved?.sites[0]?.auth).toEqual({
      type: 'basic',
      username: 'moi',
      token: '',
      hasToken: true,
    });
  });

  it('synchronisation réservée à l’application', async () => {
    const demo = createDemoBackend();
    expect(await demo.syncStatus()).toMatchObject({ configured: false });
    await expect(demo.syncNow()).rejects.toMatchObject({ code: 'unavailableInBrowser' });
  });

  it('import d’un export Notion : rien d’écrasé, dossier d’import, rapport', async () => {
    const bytes = zipSync(
      notionExport(join(__dirname, '../../../crates/notylus-core/tests/fixtures/notion-export')),
    );
    const demo = createDemoBackend({
      pickFile: async () => new Blob([bytes as Uint8Array<ArrayBuffer>]),
    });
    const report = (await demo.dataImportNotion('Importé de Notion'))!;
    expect(report).toMatchObject({ pages: 7, databases: 1, rows: 4, attachments: 2, skipped: 0 });
    expect(report.issues).toHaveLength(3);
    const tree = await demo.listPages();
    const folder = tree.find((p) => p.id === report.folderId)!;
    expect(folder).toMatchObject({ title: 'Importé de Notion', kind: 'folder' });
    expect(tree.filter((p) => p.parentId === folder.id).map((p) => p.title)).toEqual([
      'Espace de travail',
      'Archives',
    ]);
    const espace = await demo.getPage('11111111-1111-1111-1111-111111111111');
    await demo.updatePage(espace.id, { title: 'Renommé ici' });
    const again = (await demo.dataImportNotion('Importé de Notion'))!;
    expect(again).toMatchObject({ pages: 0, skipped: 6, folderId: null });
    expect((await demo.getPage(espace.id)).title).toBe('Renommé ici');
  });
});
