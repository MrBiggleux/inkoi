import { describe, expect, it } from 'vitest';
import { createDemoBackend, DEMO_ISSUES, simulateAnswer } from './demo';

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

  it('synchronisation réservée à l’application', async () => {
    const demo = createDemoBackend();
    expect(await demo.syncStatus()).toMatchObject({ configured: false });
    await expect(demo.syncNow()).rejects.toMatchObject({ code: 'unavailableInBrowser' });
  });
});
