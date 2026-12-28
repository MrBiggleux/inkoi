import type { Editor } from '@tiptap/core';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { TableGridHost } from './tableGrid';
import { useTableGrid } from './tableGridStore';

const fake = () => ({ commands: { focus: vi.fn() } }) as unknown as Editor;
let root: Root;
beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  root = createRoot(document.body.appendChild(document.createElement('div')));
});
afterEach(() => {
  act(() => root.unmount());
  useTableGrid.getState().close();
  document.body.replaceChildren();
});

it('« / Tableau » n’ouvre qu’une grille, celle de l’éditeur de la commande ; Échap ne ferme qu’elle', () => {
  const [page, row] = [fake(), fake()];
  const drawer = vi.fn();
  act(() =>
    root.render(
      <>
        <TableGridHost editor={page} />
        <div onKeyDown={drawer}>
          <TableGridHost editor={row} />
        </div>
      </>,
    ),
  );
  act(() => useTableGrid.getState().open(row, { left: 0, top: 0 }));
  expect(document.querySelectorAll('.table-grid-popover')).toHaveLength(1);
  act(() => {
    document.activeElement!.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }),
    );
  });
  expect(document.querySelector('.table-grid-popover')).toBeNull();
  expect(row.commands.focus).toHaveBeenCalled();
  expect(page.commands.focus).not.toHaveBeenCalled();
  expect(drawer).not.toHaveBeenCalled();
});
