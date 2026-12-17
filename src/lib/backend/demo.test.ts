// @vitest-environment node
// fflate sous Node (un seul royaume pour `Uint8Array`, voir archive.test.ts) ; aucun test ici ne
// touche au DOM.
import { resolveObjectURL } from 'node:buffer';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { zipSync, type Zippable } from 'fflate';
import { describe, expect, it } from 'vitest';
import { isAttachmentId } from '../attachmentId';
import type { GoogleCalendarConfig, GoogleEvent } from '../googleCalendar';
import { createDemoBackend, DEMO_ISSUES, DEMO_PAGES, simulateAnswer } from './demo';
import { createDemoSync } from './demoSync';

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

  it('pièces jointes : identifiant `uuid.ext` comme le cœur, image servie avec son type', async () => {
    const demo = createDemoBackend();
    const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="4" height="2"/>';
    // Sans type (comme un fichier venu d'une archive) : il se lit sur l'extension.
    const id = await demo.saveAttachment(new Blob([svg]), 'Phare du soir.SVG');
    expect(id).toMatch(/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}\.svg$/);
    expect(isAttachmentId(id)).toBe(true);
    const url = await demo.attachmentUrl(id);
    expect(url).toMatch(/^blob:/);
    const served = resolveObjectURL(url)!;
    expect(served.type).toBe('image/svg+xml');
    expect(await served.text()).toBe(svg);
    // La même adresse à chaque demande.
    expect(await demo.attachmentUrl(id)).toBe(url);
    // Un type déjà connu est gardé ; sans extension, l'identifiant est l'UUID seul.
    const pdf = await demo.saveAttachment(new Blob(['%PDF'], { type: 'application/pdf' }), 'a.pdf');
    expect(pdf.endsWith('.pdf')).toBe(true);
    expect(resolveObjectURL(await demo.attachmentUrl(pdf))!.type).toBe('application/pdf');
    expect(await demo.saveAttachment(new Blob(['x']), 'sans extension')).toMatch(/^[0-9a-f-]{36}$/);
    // Pièce jointe inconnue : erreur du moteur, que le bloc image montre comme « introuvable ».
    await expect(
      demo.attachmentUrl('00000000-0000-4000-8000-000000000000.png'),
    ).rejects.toMatchObject({ code: 'invalidAttachment' });
  });

  it('espaces (E1.3) : une sous-page suit son parent, un espace vide se supprime', async () => {
    const demo = createDemoBackend();
    const work = await demo.createSpace({ name: ' Travail ', color: 'blue' });
    expect(work.name).toBe('Travail');
    const project = await demo.createPage(
      { parentId: null, title: 'Projet', icon: null, kind: 'document' },
      work.id,
    );
    expect(project.spaceId).toBe(work.id);
    const child = await demo.createPage({
      parentId: project.id,
      title: 'Tâches',
      icon: null,
      kind: 'document',
    });
    expect(child.spaceId).toBe(work.id);
    const home = await demo.createPage({
      parentId: null,
      title: 'Maison',
      icon: null,
      kind: 'document',
    });
    expect(home.spaceId).toBe('personal');
    // Sous une page de « Personnel », la branche change d'espace ; à la racine, elle le garde.
    await demo.movePage(child.id, home.id, null);
    expect((await demo.listPages()).find((p) => p.id === child.id)?.spaceId).toBe('personal');
    await demo.movePage(child.id, null, null);
    expect((await demo.listPages()).find((p) => p.id === child.id)?.spaceId).toBe('personal');
    expect((await demo.movePageToSpace(child.id, work.id)).spaceId).toBe(work.id);
    // Recherche limitée à un espace.
    expect((await demo.searchPages('Tâches', 10, 'personal')).length).toBe(0);
    expect((await demo.searchPages('Tâches', 10, work.id))[0]?.spaceId).toBe(work.id);
    // Suppression : refusée tant qu'il y a des pages, puis pour le dernier espace.
    await expect(demo.deleteSpace(work.id)).rejects.toMatchObject({ code: 'spaceNotEmpty' });
    await demo.movePageToSpace(project.id, 'personal');
    await demo.movePageToSpace(child.id, 'personal');
    await demo.deleteSpace(work.id);
    // « Personnel » a encore des pages : refusé avant même la règle du dernier espace.
    await expect(demo.deleteSpace('personal')).rejects.toMatchObject({ code: 'spaceNotEmpty' });
    // Corbeille : la branche revient dans l'espace demandé si le sien n'existe plus.
    const book = await demo.createSpace({ name: 'Livre' });
    const chapter = await demo.createPage(
      { parentId: null, title: 'Chapitre', icon: null, kind: 'document' },
      book.id,
    );
    await demo.deletePage(chapter.id);
    const other = await demo.createSpace({ name: 'Autre' });
    await demo.deleteSpace(book.id);
    await demo.restoreFromTrash(chapter.id, other.id);
    expect((await demo.listPages()).find((p) => p.id === chapter.id)?.spaceId).toBe(other.id);
    expect((await demo.listSpaces()).map((s) => s.pages)).toEqual([3, 1]);
  });

  it('description de page : gardée, masquable, effacée quand elle est vide (#287)', async () => {
    const demo = createDemoBackend();
    const page = await demo.createPage({ parentId: null, title: 'Page', kind: 'document' });
    const meta = await demo.updatePageMeta(page.id, {
      description: { text: 'Une **note**  ', hidden: true },
    });
    expect(meta.description).toEqual({ text: 'Une **note**', hidden: true });
    expect(await demo.listPageMeta()).toHaveLength(1);
    await demo.deletePage(page.id);
    await demo.restoreFromTrash(page.id);
    expect((await demo.getPageMeta(page.id)).description).toEqual(meta.description);
    const cleared = await demo.updatePageMeta(page.id, {
      description: { text: '  ', hidden: false },
    });
    expect(cleared.description).toBeUndefined();
    expect(await demo.listPageMeta()).toEqual([]);
  });

  it('corbeille : une page supprimée revient avec ses sous-pages et leurs métadonnées', async () => {
    const demo = createDemoBackend();
    const root = await demo.createPage({ parentId: null, title: 'Racine', kind: 'folder' });
    const page = await demo.createPage({ parentId: root.id, title: 'Projet', kind: 'document' });
    const child = await demo.createPage({ parentId: page.id, title: 'Notes', kind: 'document' });
    await demo.updatePage(child.id, { content: { type: 'doc' } });
    const meta = await demo.updatePageMeta(child.id, { pinned: true, tags: [' A ', 'a', 'B'] });
    expect(meta.tags).toEqual(['A', 'B']);

    await demo.deletePage(page.id);
    expect((await demo.listPages()).map((p) => p.title)).toEqual(['Racine']);
    expect(await demo.listPageMeta()).toEqual([]);
    const [entry] = await demo.listTrash();
    expect(entry).toMatchObject({ pageId: page.id, title: 'Projet', pages: 2, parentId: root.id });

    expect(await demo.restoreFromTrash(page.id)).toBe(page.id);
    expect((await demo.getPage(child.id)).content).toEqual({ type: 'doc' });
    expect(await demo.getPageMeta(child.id)).toEqual(meta);
    expect((await demo.getPage(page.id)).parentId).toBe(root.id);
    expect(await demo.listTrash()).toEqual([]);
    await expect(demo.restoreFromTrash(page.id)).rejects.toMatchObject({ code: 'pageNotFound' });

    // Parent disparu : retour à la racine ; vider la corbeille.
    await demo.deletePage(page.id);
    await demo.deletePage(root.id);
    await demo.deleteFromTrash(root.id);
    await demo.restoreFromTrash(page.id);
    expect((await demo.getPage(page.id)).parentId).toBeNull();
    await demo.deletePage(page.id);
    expect(await demo.emptyTrash()).toBe(1);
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
    expect(done).toEqual({ text: '- Un\n- Deux\n- Trois', cancelled: false });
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
    expect(
      simulateAnswer({
        prompt: 'Traduis en anglais le texte Markdown suivant.\n\n---\n## Bonjour\n- [ ] Lire',
      }),
    ).toBe('## Bonjour [anglais]\n- [ ] Lire [anglais]');
    expect(
      simulateAnswer({
        prompt: 'Mets en forme le texte.\n\n---\nRéunion\n\nBudget : validé. Date fixée.',
      }),
    ).toBe('## Réunion\n\n- **Budget** : validé.\n- Date fixée.');
    expect(
      simulateAnswer({ prompt: 'Extrais les tâches.\n\n---\nAppeler Léa. Envoyer le devis.' }),
    ).toBe('- [ ] Appeler Léa\n- [ ] Envoyer le devis');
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

  it('Google Agenda simulé : comptes, agendas, évènements, connexion annulée', async () => {
    const demo = createDemoBackend();
    const config = await demo.getConnectorConfig<GoogleCalendarConfig>('google-calendar');
    expect(config).toMatchObject({
      connected: true,
      accounts: [
        { id: 'account-1', hasToken: true },
        { id: 'account-2', hasToken: true },
      ],
    });
    // Jamais de jeton ni de secret, seulement des booléens.
    expect(JSON.stringify(config)).not.toMatch(/token":"[^"]|secret":"[^"]/);

    const from = new Date(Date.now() - 86_400_000);
    const to = new Date(Date.now() + 14 * 86_400_000);
    const read = () =>
      demo.invokeConnector<{ events: GoogleEvent[] }>('google-calendar', 'events', {
        from: from.toISOString(),
        to: to.toISOString(),
      });
    const { events } = await read();
    expect(events.some((e) => e.allDay && e.title === 'Séminaire à Lyon')).toBe(true);
    expect(events.find((e) => e.title === 'Appel avec le client Acme')?.reminders).toEqual([5]);
    // Chaque évènement dit quel compte l'affiche.
    expect(events.find((e) => e.title === 'Dentiste')).toMatchObject({
      accountId: 'account-1',
      accountEmail: 'camille.martin@gmail.com',
    });
    expect(events.find((e) => e.title === 'Devis de la librairie')?.accountId).toBe('account-2');
    // Identifiants stables d'une lecture à l'autre (rappels sans doublon).
    expect((await read()).events.map((e) => e.id)).toEqual(events.map((e) => e.id));

    // Un agenda décoché disparaît ; les autres comptes ne bougent pas.
    const selectOnly = (accountId: string, keep: (primary: boolean) => boolean) =>
      demo.setConnectorConfig<GoogleCalendarConfig>('google-calendar', {
        ...config,
        accounts: [
          {
            id: accountId,
            calendars: config!.accounts
              .find((a) => a.id === accountId)!
              .calendars.map((c) => ({ id: c.id, selected: keep(c.primary) })),
          },
        ],
      } as unknown as GoogleCalendarConfig);
    await selectOnly('account-1', (primary) => primary);
    const personal = (await read()).events.filter((e) => e.accountId === 'account-1');
    expect(personal.every((e) => e.calendarName === 'Camille')).toBe(true);
    expect((await read()).events.some((e) => e.accountId === 'account-2')).toBe(true);
  });

  it('Google Agenda simulé : un agenda vu de deux comptes n’apparaît qu’une fois', async () => {
    const demo = createDemoBackend();
    const config = await demo.getConnectorConfig<GoogleCalendarConfig>('google-calendar');
    const family = 'famille@group.calendar.google.com';
    expect(config!.accounts.map((a) => a.calendars.some((c) => c.id === family))).toEqual([
      true,
      true,
    ]);
    const read = async () =>
      (
        await demo.invokeConnector<{ events: GoogleEvent[] }>('google-calendar', 'events', {
          from: new Date(Date.now() - 86_400_000).toISOString(),
          to: new Date(Date.now() + 14 * 86_400_000).toISOString(),
        })
      ).events.filter((e) => e.calendarId === family);
    const before = await read();
    // Coché aussi dans le second compte : mêmes évènements, mêmes identifiants, une seule fois.
    const both = await demo.setConnectorConfig<GoogleCalendarConfig>('google-calendar', {
      ...config,
      accounts: [{ id: 'account-2', calendars: [{ id: family, selected: true }] }],
    } as unknown as GoogleCalendarConfig);
    expect(both!.accounts[1].calendars.find((c) => c.id === family)?.selected).toBe(true);
    const shared = await read();
    expect(shared.map((e) => e.id)).toEqual(before.map((e) => e.id));
    expect(new Set(shared.map((e) => e.id)).size).toBe(shared.length);
    // Sous le compte qui le voit le mieux : le propriétaire, pas celui qui n'a que la lecture.
    expect(both!.accounts.map((a) => a.calendars.find((c) => c.id === family)?.accessRole)).toEqual(
      ['owner', 'reader'],
    );
    expect(shared.every((e) => e.accountId === 'account-1')).toBe(true);

    // Le premier compte déconnecté : le second l'affiche toujours, sous son nom.
    await demo.invokeConnector('google-calendar', 'disconnect', { accountId: 'account-1' });
    const after = await read();
    expect(after.map((e) => e.id)).toEqual(before.map((e) => e.id));
    expect(after.every((e) => e.accountId === 'account-2')).toBe(true);
  });

  it('Google Agenda simulé : ajouter, reconnecter et déconnecter un compte', async () => {
    const demo = createDemoBackend();
    type Reply = GoogleCalendarConfig;
    // Un troisième compte s'ajoute, les deux premiers restent.
    const added = await demo.invokeConnector<Reply>('google-calendar', 'connect', {});
    expect(added.connectedAccountId).toBe('account-3');
    expect(added.accounts.map((a) => a.id)).toEqual(['account-1', 'account-2', 'account-3']);
    // Une adresse déjà connectée ne fait pas de doublon.
    const again = await demo.invokeConnector<Reply>('google-calendar', 'connect', {
      accountId: 'account-2',
    });
    expect(again.connectedAccountId).toBe('account-2');
    expect(again.accounts).toHaveLength(3);

    // La déconnexion demande un compte, et ne touche que lui.
    await expect(demo.invokeConnector('google-calendar', 'disconnect', {})).rejects.toMatchObject({
      code: 'invalidInput',
    });
    const less = await demo.invokeConnector<Reply>('google-calendar', 'disconnect', {
      accountId: 'account-2',
    });
    expect(less).toMatchObject({ connected: true, revoked: true });
    expect(less.accounts.map((a) => a.id)).toEqual(['account-1', 'account-3']);
    for (const accountId of ['account-1', 'account-3'])
      await demo.invokeConnector('google-calendar', 'disconnect', { accountId });
    const config = await demo.getConnectorConfig<Reply>('google-calendar');
    expect(config).toMatchObject({ connected: false, accounts: [] });
    const { events } = await demo.invokeConnector<{ events: GoogleEvent[] }>(
      'google-calendar',
      'events',
      {},
    );
    expect(events).toEqual([]);

    // Connexion annulée, puis réglages refusés.
    const connecting = demo.invokeConnector('google-calendar', 'connect', {});
    await demo.invokeConnector('google-calendar', 'cancel_connect', {});
    await expect(connecting).rejects.toMatchObject({ code: 'connectorFailed' });
    await expect(
      demo.setConnectorConfig('google-calendar', {
        ...config,
        feeds: [{ id: '', name: 'X', secret: 'https://evil.example/x.ics' }],
      }),
    ).rejects.toMatchObject({ code: 'invalidInput' });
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
    ).rejects.toMatchObject({ code: 'connectorPageNotFound', subject: '9' });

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

  it('Confluence simulé : une page suivie modifiée par Léa, une autre par l’utilisatrice', async () => {
    const demo = createDemoBackend();
    type Change = { id: string; version: number; author: string; byMe: boolean };
    const ids = ['101', '102'];
    const first = await demo.invokeConnector<Change[]>('confluence', 'changes', { ids });
    const second = await demo.invokeConnector<Change[]>('confluence', 'changes', { ids });
    const byId = (list: Change[], id: string) => list.find((p) => p.id === id)!;
    expect(byId(second, '102').version).toBe(byId(first, '102').version + 1);
    expect(byId(second, '102')).toMatchObject({ author: 'Léa Dubois', byMe: false });
    expect(byId(second, '101')).toMatchObject({ byMe: true });
    // Les pages d'origine ne changent pas : chaque moteur a sa copie.
    expect(DEMO_PAGES.find((p) => p.id === '102')!.version).toBe(byId(first, '102').version);

    await demo.invokeConnector('confluence', 'watch', { id: '103' });
    const watched = await demo.invokeConnector<{ pages: { id: string }[] }>(
      'confluence',
      'watched',
      {},
    );
    expect(watched.pages.map((p) => p.id)).toContain('103');
  });

  it('synchronisation simulée : rejoindre un coffre, changer de dossier, se déconnecter', async () => {
    const demo = createDemoBackend();
    expect(await demo.syncStatus()).toMatchObject({ configured: false });
    await expect(demo.syncNow()).rejects.toMatchObject({ code: 'syncNotConfigured' });
    expect(await demo.syncChooseFolder()).toMatchObject({ exists: false });
    const vault = (await demo.syncChooseFolder())!;
    expect(vault.exists).toBe(true);
    const linked = await demo.syncConnect({
      folderToken: vault.token,
      passphrase: 'cheval correct agrafe',
      deviceName: 'Essai',
      remember: true,
      mode: 'join',
      replaceLocal: false,
    });
    expect(linked).toMatchObject({ unlocked: true, folder: vault.vaultDir, deviceName: 'Essai' });
    const destination = (await demo.syncChooseDestination())!;
    expect(destination.state).toBe('same-vault');
    const { status } = await demo.syncRelocate(
      { folderToken: destination.token, opId: 'op', mode: 'relink' },
      () => undefined,
      () => undefined,
    );
    expect(status).toMatchObject({ folder: destination.vaultDir, previousFolder: vault.vaultDir });
    expect(await demo.syncDisconnect()).toMatchObject({ configured: false });
  });

  it('synchronisation simulée : mêmes refus que le cœur', async () => {
    const connect = (folderToken: string, mode: 'create' | 'join') => ({
      folderToken,
      passphrase: 'cheval correct agrafe',
      deviceName: 'Essai',
      remember: true,
      mode,
      replaceLocal: false,
    });
    const move = (
      sync: ReturnType<typeof createDemoSync>,
      folderToken: string,
      mode: 'move' | 'copy' | 'relink',
      passphrase?: string,
    ) =>
      sync.syncRelocate(
        { folderToken, opId: 'op', mode, passphrase },
        () => undefined,
        () => undefined,
      );
    const refused = (code: string) => expect.objectContaining({ code });
    const pick = async (sync: ReturnType<typeof createDemoSync>) => {
      const found = [];
      for (let i = 0; i < 4; i++) found.push((await sync.syncChooseDestination())!);
      return Object.fromEntries(found.map((d) => [d.state, d.token]));
    };

    // Créer ou rejoindre : selon ce que le dossier contient.
    const off = createDemoSync();
    const [empty, vault] = [(await off.syncChooseFolder())!, (await off.syncChooseFolder())!];
    await expect(off.syncConnect(connect(empty.token, 'join'))).rejects.toEqual(
      refused('syncVaultNotFound'),
    );
    await expect(off.syncConnect(connect(vault.token, 'create'))).rejects.toEqual(
      refused('vaultExists'),
    );
    await expect(off.syncConnect(connect('inconnu', 'join'))).rejects.toEqual(
      refused('pathNotAllowed'),
    );
    for (const call of [off.syncUnlock('x', false), off.syncChooseDestination()])
      await expect(call).rejects.toEqual(refused('syncNotConfigured'));
    expect(await off.syncStatus()).toMatchObject({ configured: false });

    // Relié : déplacer et copier vers un dossier libre, relier là où ce coffre se trouve.
    const on = createDemoSync('on');
    const to = await pick(on);
    for (const mode of ['move', 'copy'] as const) {
      await expect(move(on, to['same-vault'], mode)).rejects.toEqual(refused('vaultExists'));
      await expect(move(on, to['other-vault'], mode)).rejects.toEqual(refused('vaultExists'));
      await expect(move(on, to.occupied, mode)).rejects.toEqual(refused('syncDestinationNotEmpty'));
    }
    await expect(move(on, to['other-vault'], 'relink')).rejects.toEqual(refused('vaultDifferent'));
    await expect(move(on, to.free, 'relink')).rejects.toEqual(refused('syncVaultNotFound'));
    expect((await move(on, to.free, 'move')).status.folder).toBe('/Volumes/USB/Inkoi');

    // Coffre absent : rien à copier, le passage échoue, mais l'appareil se relie ailleurs.
    const missing = createDemoSync('missing');
    const away = await pick(missing);
    await expect(missing.syncNow()).rejects.toEqual(refused('syncFolderMissing'));
    await expect(move(missing, away.free, 'copy')).rejects.toEqual(refused('notAVault'));
    expect(await move(missing, away['same-vault'], 'relink')).toMatchObject({
      sourceMissing: true,
      status: { lastError: null, previousFolder: null },
    });

    // Verrouillé et absent : la phrase ne suffit pas à déverrouiller, mais ouvre le bon dossier.
    const locked = createDemoSync('locked-missing');
    const there = await pick(locked);
    await expect(locked.syncUnlock('phrase', false)).rejects.toEqual(refused('syncFolderMissing'));
    await expect(move(locked, there.free, 'move')).rejects.toEqual(refused('syncLocked'));
    await expect(move(locked, there['same-vault'], 'relink')).rejects.toEqual(
      refused('syncLocked'),
    );
    expect((await move(locked, there['same-vault'], 'relink', 'phrase')).status.unlocked).toBe(
      true,
    );

    // Fichiers pas téléchargés (#662) : ni copie ni déplacement ; changer de dossier les compte
    // et fait attendre des pages ; l'ancien dossier ne se supprime pas, et le dit.
    const hollow = createDemoSync('undownloaded');
    const beyond = await pick(hollow);
    for (const mode of ['move', 'copy'] as const)
      await expect(move(hollow, beyond.free, mode)).rejects.toEqual(
        expect.objectContaining({ code: 'syncNotDownloaded', subject: '14' }),
      );
    expect((await hollow.syncStatus()).folder).toBe('/Users/camille/OneDrive/Inkoi');
    const relinked = await move(hollow, beyond['same-vault'], 'relink');
    expect(relinked).toMatchObject({ notDownloaded: 14, pendingPages: 2 });
    expect(relinked.status.previousFolder).toBe('/Users/camille/OneDrive/Inkoi');
    await expect(hollow.syncOldFolder('remove')).rejects.toEqual(
      expect.objectContaining({ code: 'syncFolderNotDownloaded', subject: '14' }),
    );
    expect((await hollow.syncStatus()).previousFolder).toBe('/Users/camille/OneDrive/Inkoi');
    // Sans fichier en attente, rien de tout cela.
    expect(await move(on, (await pick(on))['same-vault'], 'relink')).toMatchObject({
      notDownloaded: 0,
      pendingPages: 0,
    });
  });

  // #656 : l'archive de l'application porte les états Yjs de ses tableaux blancs (version 2).
  // Ce moteur n'en tient aucun : il la lit, importe ses pages et laisse ses états de côté. Le
  // tableau importé attend donc ses journaux, comme dans le cœur devant une archive sans états
  // (ADR 0023 § 4, #653) : c'est ce qui montre l'avis de lecture seule de la vue (#620).
  it('import d’une archive du cœur avec des états Yjs : lue, son tableau attend ses journaux', async () => {
    const bytes = readFileSync(
      join(__dirname, '../../../crates/inkoi-core/tests/fixtures/archive-avec-etats.zip'),
    );
    const demo = createDemoBackend({
      pickFile: async () => new Blob([new Uint8Array(bytes)]),
    });
    const report = (await demo.dataImport('Données importées'))!;
    expect(report).toMatchObject({
      pages: 2,
      skipped: 0,
      whiteboardsHeld: 0,
      whiteboardsAwaiting: 1,
      whiteboardsRealigned: 0,
      pagesRealigned: 0,
      statesRejected: [],
    });
    const board = (await demo.listPages()).find((p) => p.kind === 'whiteboard')!;
    expect(board.parentId).toBe(report.folderId);
    // Il se lit, et ne s'écrit pas : ni un tracé, ni son fond, ni son contenu entier.
    expect(await demo.awaitsJournal(board.id)).toBe(true);
    const before = await demo.getPage(board.id);
    const stroke = {
      id: 's-neuf',
      type: 'stroke',
      tool: 'pen',
      color: 'currentColor',
      size: 3,
      points: [{ x: 0, y: 0, p: 0.5 }],
    };
    await expect(demo.writeWhiteboard(board.id, { items: [stroke] })).rejects.toMatchObject({
      code: 'awaitingJournal',
    });
    await expect(demo.writeWhiteboard(board.id, { background: 'grid' })).rejects.toMatchObject({
      code: 'awaitingJournal',
    });
    await expect(demo.updatePage(board.id, { content: before.content })).rejects.toMatchObject({
      code: 'awaitingJournal',
    });
    expect(await demo.getPage(board.id)).toEqual(before);
    // Son titre se change toujours ; la copie modifiable, elle, est un tableau créé ici.
    await demo.updatePageFields(board.id, { title: 'Renommé' });
    const { page: copy } = await demo.copyAwaitingPage(board.id, 'Copie');
    expect(await demo.awaitsJournal(copy.id)).toBe(false);
    await demo.writeWhiteboard(copy.id, { items: [stroke] });
    expect(await demo.awaitsJournal(board.id)).toBe(true);
    // Importée de nouveau : rien n'est écrasé.
    expect(await demo.dataImport('Données importées')).toMatchObject({ pages: 0, skipped: 2 });
  });

  it('import d’un export Notion : rien d’écrasé, dossier d’import, rapport', async () => {
    const bytes = zipSync(
      notionExport(join(__dirname, '../../../crates/inkoi-core/tests/fixtures/notion-export')),
    );
    const demo = createDemoBackend({
      pickFile: async () => new Blob([bytes as Uint8Array<ArrayBuffer>]),
    });
    const report = (await demo.dataImportNotion('Importé de Notion'))!;
    // Trois pièces jointes : deux fichiers et l'image d'une page (ADR 0020). Six pages : le corps
    // d'une ligne est dans sa ligne (lot R1.5).
    expect(report).toMatchObject({ pages: 6, databases: 1, rows: 4, attachments: 3, skipped: 0 });
    const body = await demo.getRowContent(
      '33333333-3333-3333-3333-333333333333',
      '44444444-4444-4444-4444-444444444444',
    );
    expect(JSON.stringify(body)).toContain('Penser à répéter');
    expect(report.issues).toHaveLength(3);
    const tree = await demo.listPages();
    const folder = tree.find((p) => p.id === report.folderId)!;
    expect(folder).toMatchObject({ title: 'Importé de Notion', kind: 'folder' });
    expect(tree.filter((p) => p.parentId === folder.id).map((p) => p.title)).toEqual([
      'Espace de travail',
      'Archives',
    ]);
    // Image importée (ADR 0020) : en pièce jointe, citée par son nœud, et relue sans réseau. La
    // page qui la cite a pris le schéma 2, comme dans le cœur ; une page sans image reste au 1.
    const reunion = await demo.getPage('22222222-2222-2222-2222-222222222222');
    const cited = /"attachment":"([^"]+\.png)"/.exec(JSON.stringify(reunion.content))?.[1];
    expect(cited).toBeDefined();
    expect(JSON.stringify(reunion.content)).not.toContain('data:image');
    expect(await demo.attachmentUrl(cited!)).toMatch(/^blob:/);
    expect(reunion.schema).toBe(2);
    const espace = await demo.getPage('11111111-1111-1111-1111-111111111111');
    expect(espace.schema).toBe(1);
    await demo.updatePage(espace.id, { title: 'Renommé ici' });
    const again = (await demo.dataImportNotion('Importé de Notion'))!;
    expect(again).toMatchObject({ pages: 0, skipped: 5, folderId: null });
    expect((await demo.getPage(espace.id)).title).toBe('Renommé ici');
  });

  it('Notion simulé : jeton au trousseau, recherche, import avec mise à jour confirmée', async () => {
    const demo = createDemoBackend();
    await expect(demo.invokeConnector('notion', 'search', {})).rejects.toMatchObject({
      code: 'connectorFailed',
    });
    expect(await demo.setConnectorConfig('notion', { token: 'ntn_fictif' })).toEqual({
      hasToken: true,
    });
    expect(JSON.stringify(await demo.getConnectorConfig('notion'))).not.toContain('ntn_fictif');
    const { items } = await demo.invokeConnector<{ items: { id: string; object: string }[] }>(
      'notion',
      'search',
      { query: '' },
    );
    const roadmap = items[0];
    const progress: string[] = [];
    const report = await demo.notionImport(
      {
        opId: 'n1',
        roots: [{ id: roadmap.id, object: 'page' }],
        update: [],
        folderTitle: 'Importé de Notion',
      },
      (p) => progress.push(p.title),
    );
    expect(report).toMatchObject({ pages: 3, databases: 1, rows: 2, skipped: 0 });
    expect(progress).toEqual(['Feuille de route', 'Sprint 12', 'Anomalies']);
    const tree = await demo.listPages();
    expect(tree.find((p) => p.title === 'Sprint 12')?.parentId).toBe(roadmap.id);
    // Lot R1.5 : icône et corps d'une ligne gardés ; le lien vers une ligne mène à la ligne.
    const bugs = tree.find((p) => p.title === 'Anomalies')!;
    const row = (await demo.getPage(bugs.id)).content as { rows: { id: string; icon?: string }[] };
    expect(row.rows[0].icon).toBe('📄');
    expect(JSON.stringify(await demo.getRowContent(bugs.id, 'r0'))).toContain('tableaux larges');
    const sprint = await demo.getPage(tree.find((p) => p.title === 'Sprint 12')!.id);
    expect(JSON.stringify(sprint.content)).toContain(`"pageId":"${bugs.id}","rowId":"r0"`);

    // Second import : gardée, sauf mise à jour confirmée.
    await demo.updatePage(roadmap.id, { title: 'Renommée ici' });
    const roots = [{ id: roadmap.id, object: 'page' as const }];
    const kept = await demo.notionImport(
      { opId: 'n2', roots, update: [], folderTitle: 'x' },
      () => {},
    );
    expect(kept).toMatchObject({ pages: 0, skipped: 3, folderId: null });
    expect((await demo.getPage(roadmap.id)).title).toBe('Renommée ici');
    const updated = await demo.notionImport(
      { opId: 'n3', roots, update: [roadmap.id], folderTitle: 'x' },
      () => {},
    );
    expect(updated).toMatchObject({ updated: 1, skipped: 2 });
    expect((await demo.getPage(roadmap.id)).title).toBe('Feuille de route');
  });

  it('Notion simulé : import annulé, rien d’écrit', async () => {
    const demo = createDemoBackend();
    await demo.setConnectorConfig('notion', { token: 'ntn_fictif' });
    const before = (await demo.listPages()).length;
    const running = demo.notionImport(
      {
        opId: 'n4',
        roots: [{ id: 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', object: 'page' }],
        update: [],
        folderTitle: 'x',
      },
      () => void demo.notionCancel('n4'),
    );
    await expect(running).rejects.toMatchObject({ code: 'cancelled' });
    expect((await demo.listPages()).length).toBe(before);
  });
});
