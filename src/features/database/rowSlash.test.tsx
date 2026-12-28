// « / Tableau » et « / IA » dans la fiche d'une ligne : elles n'y ouvraient rien (#21).
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, expect, it } from 'vitest';
import { AiSlashPrompt } from '@/features/ai/AiSlashPrompt';
import { RowContentEditor } from '@/features/database/RowContentEditor';
import { useActiveEditor } from '@/features/editor/activeEditor';
import { settle } from '@/features/lighten/testEditors';
import type { AiConfig } from '@/lib/ai';
import { backend } from '@/lib/backend';
import { useAi, useAiPrompt } from '@/store/ai';
import { useWorkspace } from '@/store/workspace';
import { mountEditor, press, slash, unmountEditors } from '@/test/editorHost';

let cleanup = () => {};
afterEach(() => {
  cleanup();
  unmountEditors();
  act(() => {
    useAiPrompt.getState().close();
    useAi.setState({ config: null });
  });
});

it('la grille et l’invite s’ouvrent dans la fiche, une seule fois', async () => {
  const { id } = await backend.createPage({
    kind: 'database',
    parentId: null,
    title: 'Base',
    icon: null,
  });
  await backend.updatePage(id, {
    content: {
      properties: [{ id: 't', name: 'Nom', type: 'title' }],
      rows: [{ id: 'r1', cells: { t: 'Un' } }],
      views: [{ id: 'v', name: 'Tout', type: 'table' }],
      activeViewId: 'v',
    },
  });
  useWorkspace.setState({ pages: await backend.listPages(), currentId: id });
  useAi.setState({ config: { provider: 'anthropic' } as AiConfig });
  // Un document resté dessous, avec sa propre invite.
  const page = await mountEditor([]);
  const host = document.body.appendChild(document.createElement('div'));
  const root = createRoot(host);
  cleanup = () => {
    act(() => root.unmount());
    host.remove();
  };
  await act(async () =>
    root.render(
      <>
        <AiSlashPrompt editor={page.editor} />
        <RowContentEditor pageId={id} rowId="r1" onPreview={() => {}} />
      </>,
    ),
  );
  await settle(50);
  await act(async () => host.querySelector<HTMLElement>('.ProseMirror')!.focus());
  const editor = useActiveEditor.getState().editor!;
  expect(host.contains(editor.view.dom)).toBe(true);

  await slash(editor, 'table');
  expect(document.querySelectorAll('.table-grid-popover')).toHaveLength(1);
  await press('Enter');
  expect(editor.getJSON().content!.some((n) => n.type === 'table')).toBe(true);

  await slash(editor, 'ai');
  expect(document.querySelectorAll('.ai-slash')).toHaveLength(1);
});
