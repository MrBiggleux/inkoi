// Page ouverte pendant sa conversion (ADR 0020 §4) : vrai éditeur de document, vrai
// `lightenPages`, moteur de démonstration. Le gel met l'éditeur en lecture seule, mais la lecture
// seule n'arrête ni le champ de légende d'une image, ni une transaction programmée, ni un éditeur
// qui se rend lui-même la saisie : la garde est à l'enregistrement. Rien n'écrit l'ancien contenu
// par-dessus la page allégée, et rien de ce qui a été saisi pendant la conversion n'est perdu.
// (Repris de l'essai de la relecture du lot M1.5.)
import { act, useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DocumentEditor } from '@/features/editor/DocumentEditor';
import { pageEditor } from '@/features/editor/activeEditor';
import { backend } from '@/lib/backend';
import type { Page } from '@/lib/types';
import { useToasts } from '@/store/toasts';
import { useWorkspace } from '@/store/workspace';
import { lightenPages } from './lighten';
import { lightenWhile, paragraph, picture, settle, typeCaption } from './testEditors';

/** Comme `PageView` : la page relue et l'éditeur remonté à chaque révision. */
function Host({ id }: { id: string }) {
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

let cleanup = () => {};
afterEach(() => cleanup());

async function open() {
  const created = await backend.createPage(
    { kind: 'document', parentId: null, title: 'Voyage', icon: null },
    null,
  );
  await backend.updatePage(created.id, {
    content: {
      type: 'doc',
      content: [paragraph('Avant'), picture, paragraph('Après')],
    },
  });
  useWorkspace.setState({ pages: await backend.listPages(), currentId: created.id });
  const host = document.body.appendChild(document.createElement('div'));
  const root = createRoot(host);
  cleanup = () => {
    act(() => root.unmount());
    host.remove();
  };
  await act(async () => root.render(<Host id={created.id} />));
  // L'éditeur est là, son contenu enregistré (amorce du moteur de démonstration).
  await settle(750);
  const close = async () => {
    await act(async () => root.unmount());
    cleanup = () => host.remove();
  };
  return { id: created.id, host, close };
}

const stored = async (id: string) => JSON.stringify((await backend.getPage(id)).content);

describe('page ouverte pendant sa conversion', () => {
  it('sans rien pendant le gel, la page est allégée et son éditeur remplacé', async () => {
    const { id } = await open();
    expect(await stored(id)).toContain('data:image');
    const before = pageEditor();
    await act(async () => {
      await lightenPages([id]);
    });
    await settle(750);
    expect(await stored(id)).not.toContain('data:image');
    expect(pageEditor()).not.toBe(before);
    expect(pageEditor()?.isEditable).toBe(true);
  });

  it('une légende tapée pendant la conversion est gardée, sans ramener l’ancien contenu', async () => {
    const { id, host } = await open();
    let frozen: boolean | undefined;
    await lightenWhile(id, async () => {
      frozen = pageEditor()?.isEditable === false;
      await typeCaption(host, 'La plage, au matin');
    });
    expect(frozen).toBe(true);
    const after = await stored(id);
    expect(after).not.toContain('data:image');
    expect(after).toContain('"attachment":"');
    expect(after).toContain('"caption":"La plage, au matin"');
    // L'éditeur qui remplace l'ancien part du même état.
    expect(JSON.stringify(pageEditor()?.getJSON())).toContain('La plage, au matin');
  });

  it('un enregistrement qui se déclenche pendant le gel est retenu, puis fusionné', async () => {
    const { id, host } = await open();
    const saveDoc = vi.spyOn(backend, 'saveDoc');
    await lightenWhile(id, async () => {
      await typeCaption(host, 'Retenue');
      // L'enregistrement différé (600 ms) se déclenche avant la fin du gel.
      await settle(700);
      expect(saveDoc).not.toHaveBeenCalled();
    });
    // Jamais par le JSON de l'ancien éditeur : par la mise à jour seule.
    expect(
      saveDoc.mock.calls.every(([, , content]) => !JSON.stringify(content).includes('data:image')),
    ).toBe(true);
    saveDoc.mockRestore();
    const after = await stored(id);
    expect(after).not.toContain('data:image');
    expect(after).toContain('"caption":"Retenue"');
  });

  it('un éditeur qui se rend la saisie pendant le gel ne réécrit pas l’ancien contenu', async () => {
    const { id } = await open();
    await lightenWhile(id, async () => {
      // Comme une action de l'IA qui finit : elle rend la saisie à l'éditeur, puis y écrit.
      const editor = pageEditor();
      await act(async () => {
        editor?.setEditable(true);
        editor?.commands.insertContentAt(1, 'Écrit pendant la conversion. ');
      });
    });
    const after = await stored(id);
    expect(after).not.toContain('data:image');
    expect(after).toContain('Écrit pendant la conversion. Avant');
    expect(after).toContain('"caption":"La plage"');
  });

  it('page fermée pendant le gel avec une saisie en attente : fusionnée, jamais par son JSON', async () => {
    const { id, host, close } = await open();
    const saveDoc = vi.spyOn(backend, 'saveDoc');
    await lightenWhile(id, async () => {
      await typeCaption(host, 'Fermée pendant le gel');
      await close();
    });
    expect(saveDoc).not.toHaveBeenCalled();
    saveDoc.mockRestore();
    const after = await stored(id);
    expect(after).not.toContain('data:image');
    expect(after).toContain('"caption":"Fermée pendant le gel"');
  });

  it('conversion en échec : la saisie retenue pendant le gel est enregistrée, la saisie reprend', async () => {
    const { id, host } = await open();
    const spy = vi.spyOn(backend, 'lightenPage').mockImplementation(async () => {
      await typeCaption(host, 'Pendant l’échec');
      await settle(700);
      throw new Error('disque plein');
    });
    const report = await lightenPages([id]);
    await settle(750);
    spy.mockRestore();
    expect(report?.failed).toHaveLength(1);
    // La page est restée comme elle était, avec ce qui vient d'y être saisi.
    const after = await stored(id);
    expect(after).toContain('data:image');
    expect(after).toContain('"caption":"Pendant l’échec"');
    expect(pageEditor()?.isEditable).toBe(true);
  });

  it('fusion en échec après la conversion : dite, puis retentée, la saisie n’est pas perdue', async () => {
    const { id, host } = await open();
    useToasts.setState({ toasts: [] });
    const merge = vi
      .spyOn(backend, 'mergeDocUpdate')
      .mockRejectedValueOnce(new Error('base occupée'));
    const unhandled: unknown[] = [];
    const note = (reason: unknown) => unhandled.push(reason);
    process.on('unhandledRejection', note);
    await lightenWhile(id, async () => {
      await typeCaption(host, 'Fusion refusée');
      await settle(700);
    });
    process.off('unhandledRejection', note);
    expect(merge.mock.calls.length).toBeGreaterThanOrEqual(2);
    merge.mockRestore();
    expect(unhandled).toEqual([]);
    expect(useToasts.getState().toasts.some((toast) => toast.kind === 'error')).toBe(true);
    const after = await stored(id);
    expect(after).not.toContain('data:image');
    expect(after).toContain('"caption":"Fusion refusée"');
  });

  it('deux enregistrements retenus pendant le gel repartent dans l’ordre, l’un après l’autre', async () => {
    const { id, host } = await open();
    const order: string[] = [];
    const real = backend.saveDoc;
    const saveDoc = vi
      .spyOn(backend, 'saveDoc')
      .mockImplementation(async function (page, update, content) {
        const caption = /"caption":"([^"]*)"/.exec(JSON.stringify(content))?.[1] ?? '';
        order.push(`début ${caption}`);
        // Le premier est lent : le second ne doit pas le doubler.
        if (caption === 'Une') await new Promise((done) => setTimeout(done, 80));
        const saved = await real.call(backend, page, update, content);
        order.push(`fin ${caption}`);
        return saved;
      });
    const spy = vi.spyOn(backend, 'lightenPage').mockImplementation(async () => {
      await typeCaption(host, 'Une');
      await settle(700);
      await typeCaption(host, 'Deux');
      await settle(700);
      throw new Error('disque plein');
    });
    await lightenPages([id]);
    await settle(750);
    spy.mockRestore();
    saveDoc.mockRestore();
    expect(order).toEqual(['début Une', 'fin Une', 'début Deux', 'fin Deux']);
    expect(await stored(id)).toContain('"caption":"Deux"');
  });
});
