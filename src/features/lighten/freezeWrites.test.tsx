// Le gel d'une page (ADR 0020 §4) et les écritures que la PR 501 a déplacées autour de lui
// (ADR 0021 §4). Vrais éditeurs, vrai `lightenPages`, moteur de démonstration.
// - L'écriture en cours d'une fiche : le gel l'attend par la promesse de la fiche (`settle`).
// - La conversion en cours dans le moteur, sous la règle du contrat (`readAfterWrite`) : une
//   lecture de la page l'attend, un enregistrement retenu par le gel ne la bloque pas.
// - Une fiche refermée juste avant l'action : son écriture encore en cours passe avant la
//   conversion.
// - Le changement de page : `useWorkspace.open` écrit ce qui attendait (`flushPendingSaves`).
//   L'enregistrement d'un éditeur gelé ne doit ni partir à ce moment-là (il écrirait l'ancien
//   contenu pendant la conversion), ni rester retenu une fois le gel fini.
import { act, useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { RowContentEditor } from '@/features/database/RowContentEditor';
import { DocumentEditor } from '@/features/editor/DocumentEditor';
import { freezePage } from '@/features/editor/editorFreeze';
import { backend } from '@/lib/backend';
import { demoBackend } from '@/lib/backend/demo';
import { flushPendingSaves } from '@/lib/hooks';
import type { Page } from '@/lib/types';
import { useWorkspace } from '@/store/workspace';
import { lightenPages } from './lighten';
import { lightenWhile, paragraph, picture, settle, typeCaption } from './testEditors';

let cleanup = () => {};
afterEach(() => {
  cleanup();
  // Un test qui échoue avant de retirer ses espions ne les laisse pas au suivant.
  vi.restoreAllMocks();
});

function mount(node: React.ReactNode) {
  const host = document.body.appendChild(document.createElement('div'));
  const root = createRoot(host);
  cleanup = () => {
    act(() => root.unmount());
    host.remove();
  };
  return {
    host,
    render: () => act(async () => root.render(node)),
    close: () => act(async () => root.unmount()),
  };
}

/** Comme `PageView` : la page relue et l'éditeur remonté à chaque révision. */
function DocumentHost({ id }: { id: string }) {
  const revision = useWorkspace((s) => s.revisions[id] ?? 0);
  const [page, setPage] = useState<Page | null>(null);
  useEffect(() => {
    let cancelled = false;
    void backend.getPage(id).then((read) => {
      if (!cancelled) setPage(read);
    });
    return () => {
      cancelled = true;
    };
  }, [id, revision]);
  return page ? (
    <div key={`${id}:${revision}`}>
      <DocumentEditor page={page} />
    </div>
  ) : null;
}

/** Une autre page, vers laquelle partir. */
async function elsewhere() {
  const other = await backend.createPage(
    { kind: 'document', parentId: null, title: 'Ailleurs', icon: null },
    null,
  );
  return other.id;
}

describe('le gel et l’écriture en cours d’une fiche', () => {
  it('attend ce que la fiche a déjà émis avant de laisser convertir la base (`settle`)', async () => {
    const created = await backend.createPage(
      { kind: 'database', parentId: null, title: 'Base', icon: null },
      null,
    );
    const id = created.id;
    await backend.updatePage(id, {
      content: {
        properties: [{ id: 't', name: 'Nom', type: 'title' }],
        rows: [{ id: 'r1', cells: { t: 'Un' }, content: { type: 'doc', content: [picture] } }],
        views: [{ id: 'v', name: 'Tout', type: 'table' }],
        activeViewId: 'v',
      },
    });
    useWorkspace.setState({ pages: await backend.listPages(), currentId: id, currentRowId: null });
    const { host, render } = mount(
      <RowContentEditor pageId={id} rowId="r1" onPreview={() => {}} />,
    );
    await render();
    await settle(50);

    // Comme dans l'application : l'écriture de la fiche prend du temps.
    const original = backend.setRowContent;
    const slow = vi.spyOn(backend, 'setRowContent').mockImplementation(async function (...args) {
      await new Promise((done) => setTimeout(done, 60));
      return original.apply(backend, args);
    });
    await typeCaption(host, 'En cours');
    // L'action écrit d'abord ce qui attendait, puis gèle, dans le même tour (`lightenOne`).
    flushPendingSaves();
    const frozen = freezePage(id);
    let settled = false;
    void frozen.settled().then(() => (settled = true));
    await settle(20);
    expect(slow).toHaveBeenCalledTimes(1);
    expect(settled).toBe(false);
    await settle(80);
    expect(settled).toBe(true);
    frozen.thaw();
    slow.mockRestore();
    expect(JSON.stringify(await backend.getRowContent(id, 'r1'))).toContain('En cours');
  });
});

describe('conversion en cours dans le moteur (`lightenPage` sous la règle du contrat)', () => {
  it('une lecture de la page l’attend, un enregistrement retenu ne la bloque pas', async () => {
    const created = await backend.createPage(
      { kind: 'document', parentId: null, title: 'Voyage', icon: null },
      null,
    );
    const id = created.id;
    await backend.updatePage(id, {
      content: { type: 'doc', content: [paragraph('Avant'), picture, paragraph('Après')] },
    });
    useWorkspace.setState({ pages: await backend.listPages(), currentId: id, currentRowId: null });
    const { host, render } = mount(<DocumentHost id={id} />);
    await render();
    await settle(750);

    const order: string[] = [];
    let read: Promise<unknown> = Promise.resolve();
    // Sous la règle (`readAfterWrite`) : c'est la commande du moteur qui dure, comme dans
    // l'application, où l'écrivain est tenu le temps de la conversion.
    const convert = demoBackend.lightenPage;
    const slow = vi.spyOn(demoBackend, 'lightenPage').mockImplementation(async function (page) {
      const done = await convert.call(demoBackend, page);
      // Une autre vue lit la page (onglet rouvert, vue intégrée) : sans l'attendre ici, la
      // conversion n'en dépend pas.
      read = backend.getPage(page).then((seen) => {
        order.push(
          `lu, ${JSON.stringify(seen.content).includes('data:image') ? 'avant' : 'après'} la conversion`,
        );
      });
      // Une légende tapée, dont l'enregistrement différé (600 ms) se déclenche : retenu par le gel.
      await typeCaption(host, 'Pendant');
      await settle(700);
      order.push('convertie');
      return done;
    });
    const saveDoc = vi.spyOn(backend, 'saveDoc');
    // Si la conversion attendait l'enregistrement retenu, ou l'inverse, ceci ne finirait pas.
    const report = await lightenPages([id]);
    await read;
    await settle(750);
    slow.mockRestore();
    expect(report).toMatchObject({ pages: 1, images: 1, failed: [] });
    expect(order).toEqual(['convertie', 'lu, après la conversion']);
    // L'enregistrement retenu est reparti par la fusion, pas avec le JSON d'avant.
    expect(
      saveDoc.mock.calls.every(([, , content]) => !JSON.stringify(content).includes('data:image')),
    ).toBe(true);
    saveDoc.mockRestore();
    const stored = JSON.stringify((await backend.getPage(id)).content);
    expect(stored).toContain('"caption":"Pendant"');
    expect(stored).not.toContain('data:image');
  });
});

describe('fiche refermée juste avant l’action', () => {
  it('son écriture encore en cours passe avant la conversion, qui ne la connaît que par le moteur', async () => {
    const created = await backend.createPage(
      { kind: 'database', parentId: null, title: 'Base', icon: null },
      null,
    );
    const id = created.id;
    await backend.updatePage(id, {
      content: {
        properties: [{ id: 't', name: 'Nom', type: 'title' }],
        rows: [
          {
            id: 'r1',
            cells: { t: 'Un' },
            content: { type: 'doc', content: [paragraph('Fiche'), picture] },
          },
        ],
        views: [{ id: 'v', name: 'Tout', type: 'table' }],
        activeViewId: 'v',
      },
    });
    useWorkspace.setState({ pages: await backend.listPages(), currentId: id, currentRowId: null });
    const { host, render, close } = mount(
      <RowContentEditor pageId={id} rowId="r1" onPreview={() => {}} />,
    );
    await render();
    await settle(50);

    // Sous la règle : l'écriture de la fiche dure dans le moteur, comme dans l'application.
    const write = demoBackend.setRowContent;
    const slow = vi.spyOn(demoBackend, 'setRowContent').mockImplementation(async function (
      ...args
    ) {
      await new Promise((done) => setTimeout(done, 80));
      return write.apply(demoBackend, args);
    });
    await typeCaption(host, 'Refermée');
    // La fiche se ferme : son enregistrement différé part au démontage, et plus personne ne le
    // suit (ni le magasin des pages, ni le gel, qui ne connaît que les éditeurs ouverts).
    await close();
    expect(slow).toHaveBeenCalledTimes(1);
    const report = await lightenPages([id]);
    await settle(200);
    slow.mockRestore();
    expect(report).toMatchObject({ pages: 1, images: 1, failed: [] });
    // L'ancien contenu, parti le premier, n'est pas revenu par-dessus la base allégée.
    const stored = JSON.stringify(await backend.getRowContent(id, 'r1'));
    expect(stored).toContain('Refermée');
    expect(stored).toContain('"attachment"');
    expect(stored).not.toContain('data:image');
    expect((await backend.lightenPlan()).pages).not.toContain(id);
  });
});

describe('changer de page pendant le gel', () => {
  it('fiche d’une ligne : sa saisie est retenue, puis écrite, et la base reconvertie', async () => {
    const created = await backend.createPage(
      { kind: 'database', parentId: null, title: 'Base', icon: null },
      null,
    );
    const id = created.id;
    await backend.updatePage(id, {
      content: {
        properties: [{ id: 't', name: 'Nom', type: 'title' }],
        rows: [
          {
            id: 'r1',
            cells: { t: 'Un' },
            content: { type: 'doc', content: [paragraph('Fiche'), picture] },
          },
        ],
        views: [{ id: 'v', name: 'Tout', type: 'table' }],
        activeViewId: 'v',
      },
    });
    const other = await elsewhere();
    useWorkspace.setState({ pages: await backend.listPages(), currentId: id, currentRowId: null });
    const { host, render } = mount(
      <RowContentEditor pageId={id} rowId="r1" onPreview={() => {}} />,
    );
    await render();
    await settle(50);

    const write = vi.spyOn(backend, 'setRowContent');
    const { passes, report } = await lightenWhile(id, async () => {
      await typeCaption(host, 'En partant');
      // Onglet suivant, lien, palette : tout passe par `open`, qui écrit ce qui attendait.
      await act(async () => useWorkspace.getState().open(other));
      await settle(20);
      // Pas pendant le gel : l'ancien contenu partirait par-dessus la conversion en cours.
      expect(write).not.toHaveBeenCalled();
    });
    // Ni retenue pour toujours : écrite à la fin du gel, et la base convertie une seconde fois.
    expect(write).toHaveBeenCalledTimes(1);
    write.mockRestore();
    expect(passes).toBe(2);
    expect(report).toMatchObject({ pages: 1, busy: [] });
    const stored = JSON.stringify(await backend.getRowContent(id, 'r1'));
    expect(stored).toContain('En partant');
    expect(stored).toContain('"attachment"');
    expect(stored).not.toContain('data:image');
  });

  it('document : sa saisie est retenue, puis fusionnée, jamais écrite avec l’ancien contenu', async () => {
    const created = await backend.createPage(
      { kind: 'document', parentId: null, title: 'Voyage', icon: null },
      null,
    );
    const id = created.id;
    await backend.updatePage(id, {
      content: { type: 'doc', content: [paragraph('Avant'), picture, paragraph('Après')] },
    });
    const other = await elsewhere();
    useWorkspace.setState({ pages: await backend.listPages(), currentId: id, currentRowId: null });
    const { host, render } = mount(<DocumentHost id={id} />);
    await render();
    // L'éditeur est là, son contenu enregistré (amorce du moteur de démonstration).
    await settle(750);

    const saveDoc = vi.spyOn(backend, 'saveDoc');
    const merge = vi.spyOn(backend, 'mergeDocUpdate');
    await lightenWhile(id, async () => {
      await typeCaption(host, 'En partant');
      await act(async () => useWorkspace.getState().open(other));
      await settle(20);
      expect(saveDoc).not.toHaveBeenCalled();
      expect(merge).not.toHaveBeenCalled();
    });
    // À la fin du gel : la mise à jour seule, fusionnée ; le JSON d'avant n'est jamais parti.
    expect(merge).toHaveBeenCalledTimes(1);
    expect(
      saveDoc.mock.calls.every(([, , content]) => !JSON.stringify(content).includes('data:image')),
    ).toBe(true);
    saveDoc.mockRestore();
    merge.mockRestore();
    const stored = JSON.stringify((await backend.getPage(id)).content);
    expect(stored).toContain('"caption":"En partant"');
    expect(stored).toContain('"attachment":"');
    expect(stored).not.toContain('data:image');
  });
});
