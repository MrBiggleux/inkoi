// Rétroliens d'une ligne relus après l'écriture du contenu d'une fiche qui la cite (ADR 0021 §5) :
// relecture de la PR 508, point 7. Vraie fiche (`RowContentEditor`), vrai panneau Rétroliens,
// moteur de démonstration.
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, describe, expect, it } from 'vitest';
import { RowContentEditor } from '@/features/database/RowContentEditor';
import { useActiveEditor } from '@/features/editor/activeEditor';
import { useBacklinkSources } from '@/features/editor/backlinks';
import { settle } from '@/features/lighten/testEditors';
import { backend } from '@/lib/backend';
import { useWorkspace } from '@/store/workspace';

let cleanup = () => {};
afterEach(() => cleanup());

function Sources({ pageId, rowId }: { pageId: string; rowId: string }) {
  const sources = useBacklinkSources(pageId, rowId);
  return (
    <p className="sources">
      {sources === null ? '…' : sources.map((s) => `${s.pageId}/${s.rowId ?? ''}`).join(' ')}
    </p>
  );
}

describe('rétroliens d’une ligne après l’écriture d’une fiche', () => {
  it('une mention tapée dans la fiche de r2 apparaît dans les rétroliens de r1', async () => {
    const created = await backend.createPage(
      { kind: 'database', parentId: null, title: 'Base', icon: null },
      null,
    );
    const id = created.id;
    await backend.updatePage(id, {
      content: {
        properties: [{ id: 't', name: 'Nom', type: 'title' }],
        rows: [
          { id: 'r1', cells: { t: 'Un' } },
          { id: 'r2', cells: { t: 'Deux' } },
        ],
        views: [{ id: 'v', name: 'Tout', type: 'table' }],
        activeViewId: 'v',
      },
    });
    useWorkspace.setState({ pages: await backend.listPages(), currentId: id });
    const host = document.body.appendChild(document.createElement('div'));
    const root: Root = createRoot(host);
    cleanup = () => {
      act(() => root.unmount());
      host.remove();
    };
    await act(async () =>
      root.render(
        <>
          <RowContentEditor pageId={id} rowId="r2" onPreview={() => {}} />
          <Sources pageId={id} rowId="r1" />
        </>,
      ),
    );
    await settle(50);
    const shown = () => host.querySelector('.sources')?.textContent;
    expect(shown()).toBe('');

    await act(async () => {
      useActiveEditor.getState().editor?.commands.insertContent({
        type: 'pageMention',
        attrs: { pageId: id, rowId: 'r1', title: 'Un' },
      });
    });
    const stamp = useWorkspace.getState().pages.find((p) => p.id === id)?.updatedAt;
    // L'enregistrement différé de la fiche (600 ms), puis la relecture.
    await settle(800);
    expect(shown()).toBe(`${id}/r2`);
    // La date de la base, elle, ne bouge pas : une base ouverte qui a une relation vers celle-ci
    // la relirait en entier (`useRelatedDatabases`) à chaque enregistrement de la fiche.
    expect(useWorkspace.getState().pages.find((p) => p.id === id)?.updatedAt).toBe(stamp);
  });
});
