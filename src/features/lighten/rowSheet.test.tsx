// Fiche d'une ligne ouverte pendant la conversion de sa base (ADR 0020 §4) : vraie fiche
// (`RowContentEditor`), vrai `lightenPages`, moteur de démonstration. Le contenu d'une fiche n'a
// pas de fusion : ce qui y est saisi pendant la conversion repart avec l'ancien contenu, et la
// base est convertie une seconde fois. Rien n'est perdu, rien ne reste en `data:`.
// (Repris des essais de la seconde relecture du lot M1.5.)
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { RowContentEditor } from '@/features/database/RowContentEditor';
import { useActiveEditor } from '@/features/editor/activeEditor';
import { backend } from '@/lib/backend';
import { useWorkspace } from '@/store/workspace';
import { lightenWhile, paragraph, picture, settle, typeCaption } from './testEditors';

const sheet = () => useActiveEditor.getState().editor;
let cleanup = () => {};
afterEach(() => cleanup());

/** Une base dont la ligne `r1` porte une image incorporée ; `mount` ouvre sa fiche. */
async function base() {
  const created = await backend.createPage(
    { kind: 'database', parentId: null, title: 'Base', icon: null },
    null,
  );
  await backend.updatePage(created.id, {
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
  const id = created.id;
  useWorkspace.setState({ pages: await backend.listPages(), currentId: id });
  const host = document.body.appendChild(document.createElement('div'));
  const root: Root = createRoot(host);
  let mounted = false;
  cleanup = () => {
    if (mounted) act(() => root.unmount());
    host.remove();
  };
  const mount = async () => {
    mounted = true;
    await act(async () =>
      root.render(<RowContentEditor pageId={id} rowId="r1" onPreview={() => {}} />),
    );
    await settle(50);
  };
  const close = async () => {
    mounted = false;
    await act(async () => root.unmount());
  };
  const stored = async () => JSON.stringify(await backend.getRowContent(id, 'r1'));
  return { id, host, mount, close, stored };
}

describe('fiche d’une ligne ouverte pendant la conversion de sa base', () => {
  it('sans rien pendant le gel, la fiche est allégée et relue', async () => {
    const { id, mount, stored } = await base();
    await mount();
    expect(await stored()).toContain('data:image');
    const { report, passes } = await lightenWhile(id, async () => {});
    expect(passes).toBe(1);
    expect(report).toMatchObject({ pages: 1, images: 1, busy: [] });
    expect(await stored()).not.toContain('data:image');
    expect(JSON.stringify(sheet()?.getJSON())).toContain('"attachment"');
    expect(sheet()?.isEditable).toBe(true);
  });

  it('une légende tapée juste avant la fin du gel est gardée (enregistrement différé pas encore parti)', async () => {
    const { id, host, mount, stored } = await base();
    await mount();
    const { report, passes } = await lightenWhile(id, async () => {
      // Moins de 600 ms avant la fin du gel : l'enregistrement différé de la fiche n'est pas
      // encore parti. Il part avec le gel, retenu comme les autres.
      await typeCaption(host, 'La plage, au matin');
    });
    // Le contenu d'avant est reparti avec la légende : la base a été convertie une seconde fois.
    expect(passes).toBe(2);
    expect(report).toMatchObject({ pages: 1, busy: [] });
    for (const seen of [await stored(), JSON.stringify(sheet()?.getJSON())]) {
      expect(seen).toContain('au matin');
      expect(seen).toContain('"attachment"');
      expect(seen).not.toContain('data:image');
    }
    // Une frappe ensuite écrit ce que montre l'écran : la légende y est toujours.
    await act(async () => {
      sheet()?.commands.insertContentAt(1, 'Suite. ');
    });
    await settle(750);
    const final = await stored();
    expect(final).toContain('Suite. Fiche');
    expect(final).toContain('au matin');
    expect(final).not.toContain('data:image');
  });

  it('une légende enregistrée pendant le gel est retenue, puis la base reconvertie', async () => {
    const { id, host, mount, stored } = await base();
    await mount();
    const write = vi.spyOn(backend, 'setRowContent');
    const { passes } = await lightenWhile(id, async () => {
      await typeCaption(host, 'Retenue');
      // L'enregistrement différé (600 ms) se déclenche pendant le gel : rien ne part.
      await settle(700);
      expect(write).not.toHaveBeenCalled();
    });
    write.mockRestore();
    expect(passes).toBe(2);
    const after = await stored();
    expect(after).toContain('Retenue');
    expect(after).not.toContain('data:image');
    expect(JSON.stringify(sheet()?.getJSON())).toContain('Retenue');
  });

  it('fiche fermée pendant le gel avec une saisie en attente : gardée, base reconvertie', async () => {
    const { id, host, mount, close, stored } = await base();
    await mount();
    const { passes } = await lightenWhile(id, async () => {
      await typeCaption(host, 'Fermée');
      // La fiche se ferme : son enregistrement différé part au démontage, pendant le gel. Il
      // est attendu avant le second passage, bien que plus personne ne suive cet éditeur.
      await close();
    });
    expect(passes).toBe(2);
    const after = await stored();
    expect(after).toContain('Fermée');
    expect(after).not.toContain('data:image');
    expect((await backend.lightenPlan()).pages).not.toContain(id);
  });

  it('fiche ouverte pendant le gel : elle attend la fin de la conversion pour lire son contenu', async () => {
    const { id, mount, stored } = await base();
    // Comme l'IPC de l'application : la fiche reçoit une copie du contenu, pas l'objet du moteur.
    const read = backend.getRowContent;
    const copy = vi.spyOn(backend, 'getRowContent').mockImplementation(async function (page, row) {
      const content = await read.call(backend, page, row);
      return content === null ? null : (JSON.parse(JSON.stringify(content)) as unknown);
    });
    let duringFreeze: string | undefined;
    const { report } = await lightenWhile(
      id,
      async () => {},
      async () => {
        // La base est gelée, pas encore convertie : la fiche s'ouvre.
        await mount();
        duringFreeze = JSON.stringify(sheet()?.getJSON() ?? null);
      },
    );
    await settle(100);
    // Rien à l'écran tant que la base est gelée, puis le contenu converti.
    expect(duringFreeze).toBe('null');
    expect(report).toMatchObject({ pages: 1, busy: [] });
    expect(JSON.stringify(sheet()?.getJSON())).not.toContain('data:image');
    expect(sheet()?.isEditable).toBe(true);
    // Sa première frappe ne remet pas l'ancien contenu en base.
    await act(async () => {
      sheet()?.commands.insertContentAt(1, 'Suite. ');
    });
    await settle(750);
    copy.mockRestore();
    const final = await stored();
    expect(final).toContain('Suite. Fiche');
    expect(final).toContain('"attachment"');
    expect(final).not.toContain('data:image');
    expect((await backend.lightenPlan()).pages).not.toContain(id);
  });
});
