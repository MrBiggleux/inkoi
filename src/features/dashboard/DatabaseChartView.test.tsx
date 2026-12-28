// Bloc « Graphique de base » (#21), dans un vrai éditeur et sur le moteur de démonstration.
import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { settle } from '@/features/lighten/testEditors';
import { backend } from '@/lib/backend';
import { useWorkspace } from '@/store/workspace';
import { button, click, mountEditor, press, slash, unmountEditors } from '@/test/editorHost';

let base = '';
beforeEach(async () => {
  const page = await backend.createPage({
    kind: 'database',
    parentId: null,
    title: 'Chantier',
    icon: null,
  });
  base = page.id;
  await backend.updatePage(base, {
    content: {
      properties: [
        { id: 't', name: 'Nom', type: 'title' },
        {
          id: 's',
          name: 'Statut',
          type: 'select',
          options: [
            { id: 'a', name: 'À faire', color: 'gray' },
            { id: 'f', name: 'Fait', color: 'green' },
          ],
        },
      ],
      rows: [
        { id: 'r1', cells: { t: 'Un', s: 'a' } },
        { id: 'r2', cells: { t: 'Deux', s: 'f' } },
      ],
      views: [{ id: 'v', name: 'Tout', type: 'table' }],
      activeViewId: 'v',
    },
  });
  const pages = await backend.listPages();
  useWorkspace.setState({ pages: pages.filter((p) => p.id === base), revisions: {} });
});
afterEach(() => {
  unmountEditors();
  vi.restoreAllMocks();
});

const chart = (attrs: object = {}) => ({
  type: 'databaseChart',
  attrs: { pageId: base, groupBy: 's', ...attrs },
});
const first = (content: { type?: string; attrs?: object }[] | undefined) =>
  content!.find((n) => n.type === 'databaseChart');

describe('bloc « Graphique de base »', () => {
  it('« / » insère le bloc, Entrée prend la base et montre un premier graphique', async () => {
    const { editor, host } = await mountEditor([]);
    await slash(editor, 'databaseChart');
    expect(document.activeElement).toBe(host.querySelector('.block-ref-picker input'));
    await press('Enter');
    await settle(80);
    expect(first(editor.getJSON().content)?.attrs).toMatchObject({
      pageId: base,
      op: 'count',
      groupBy: 's',
    });
    expect(host.querySelector('figcaption')?.textContent).toBe('Nombre de lignes par « Statut »');
    // Le focus est revenu au texte.
    expect(editor.view.dom.contains(document.activeElement)).toBe(true);
    expect(document.activeElement?.closest('.sheet-embed')).toBeNull();
  });

  it('Échap retire le bloc vide et rend le focus au texte', async () => {
    const { editor } = await mountEditor([]);
    await slash(editor, 'databaseChart');
    await press('Escape');
    expect(first(editor.getJSON().content)).toBeUndefined();
    expect(document.activeElement).toBe(editor.view.dom);
  });

  it('suit la base quand elle change', async () => {
    const run = vi.spyOn(backend, 'dashboardRun');
    await mountEditor([chart()]);
    const before = run.mock.calls.length;
    await act(async () => useWorkspace.setState({ revisions: { [base]: 1 } }));
    await settle(30);
    expect(run.mock.calls.length).toBe(before + 1);
  });

  it('en lecture seule, le réglage disparaît', async () => {
    expect(button('Régler le graphique', (await mountEditor([chart()])).host)).toBeDefined();
    const { host } = await mountEditor([chart()], { editable: false });
    expect(host.querySelector('.database-chart')).not.toBeNull();
    expect(button('Régler le graphique', host)).toBeUndefined();
  });

  it('dit la panne du calcul au lieu d’attendre', async () => {
    vi.spyOn(backend, 'dashboardRun').mockRejectedValue(new Error('panne'));
    const { host } = await mountEditor([chart()]);
    expect(host.querySelector('.loading-bar')).toBeNull();
    expect(host.querySelector('.sheet-embed-missing')?.textContent).toBeTruthy();
  });

  it('sans regroupement, ne calcule rien et dit quoi faire', async () => {
    const run = vi.spyOn(backend, 'dashboardRun');
    const { host } = await mountEditor([chart({ groupBy: null })]);
    expect(run).not.toHaveBeenCalled();
    expect(host.querySelector('.sheet-embed-missing')?.textContent).toContain('regrouper');
  });

  it('le réglage enregistré va dans le document', async () => {
    const { editor, host } = await mountEditor([chart()]);
    await click(button('Régler le graphique', host));
    await settle(100);
    await click(document.querySelector('input[value="donut"]'));
    await click(button('Enregistrer'));
    expect(first(editor.getJSON().content)?.attrs).toMatchObject({ chart: 'donut', groupBy: 's' });
  });

  it('se copie et se colle avec ses réglages', async () => {
    const { editor } = await mountEditor([chart({ title: 'Suivi', chart: 'line' })]);
    const copy = await mountEditor([]);
    await act(async () => void copy.editor.commands.setContent(editor.getHTML()));
    expect(first(copy.editor.getJSON().content)?.attrs).toMatchObject({
      pageId: base,
      title: 'Suivi',
      chart: 'line',
      groupBy: 's',
    });
  });
});
