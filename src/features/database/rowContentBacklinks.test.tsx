// Rétroliens d'une ligne relus après l'écriture du contenu d'une fiche qui la cite (ADR 0021 §5) :
// relecture de la PR 508, point 7. Vraie fiche (`RowContentEditor`), vrai panneau Rétroliens,
// moteur de démonstration.
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, describe, expect, it } from 'vitest';
import { RowContentEditor } from '@/features/database/RowContentEditor';
import { useActiveEditor } from '@/features/editor/activeEditor';
import { useBacklinkSources } from '@/features/editor/backlinks';
import type { DatabaseContent } from '@/features/database/model';
import { relatedDatabase } from '@/features/database/relations';
import { useRelatedDatabases } from '@/features/database/useRelatedDatabases';
import { settle } from '@/features/lighten/testEditors';
import { backend } from '@/lib/backend';
import { rowsStampOf, useWorkspace } from '@/store/workspace';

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

/** Une autre base ouverte, reliée à `target` : elle lit cette base, et la relit quand elle change. */
function Related({ db }: { db: DatabaseContent }) {
  useRelatedDatabases('autre', db);
  return null;
}
const relatedTo = (target: string) =>
  ({
    properties: [{ id: 'l', name: 'Lien', type: 'relation', relation: { databaseId: target } }],
    rows: [],
    views: [{ id: 'v', name: 'Tout', type: 'table' }],
    activeViewId: 'v',
  }) as unknown as DatabaseContent;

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
    const related = relatedTo(id);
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
          <Related db={related} />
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
    const rows = rowsStampOf(useWorkspace.getState(), id);
    const read = relatedDatabase(id);
    expect(read?.rows).toHaveLength(2);
    // L'enregistrement différé de la fiche (600 ms), puis la relecture.
    await settle(800);
    expect(shown()).toBe(`${id}/r2`);
    // Relecture de la PR 517, point 5 : la date de la base est relevée, comme le cœur l'a fait
    // (récents, « modifié il y a ») ; celle que suivent les bases reliées ne bouge pas : une base
    // ouverte qui a une relation vers celle-ci la relirait en entier (`useRelatedDatabases`) à
    // chaque enregistrement de la fiche.
    expect(useWorkspace.getState().pages.find((p) => p.id === id)?.updatedAt).not.toBe(stamp);
    expect(rowsStampOf(useWorkspace.getState(), id)).toBe(rows);
    expect(relatedDatabase(id)).toBe(read);
    // Une écriture de la base elle-même : les bases reliées la relisent.
    const content = (await backend.getPage(id)).content;
    await act(async () => {
      await useWorkspace.getState().updateContent(id, content);
    });
    await settle(50);
    expect(rowsStampOf(useWorkspace.getState(), id)).not.toBe(rows);
    expect(relatedDatabase(id)).not.toBe(read);
  });
});
