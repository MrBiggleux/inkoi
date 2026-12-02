// Glisser-déposer de l'arbre : le glisser se termine aussi quand la fenêtre perd la main en plein
// glisser (autre application passée au premier plan, fenêtre ou onglet caché). Sans cela, l'arbre
// restait marqué « en glisser » (`.dragging`, survol neutralisé) jusqu'au prochain relâcher.
import { act, useRef } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { PageSummary } from '@/lib/types';
import type { TreeRow } from './tree';
import { useTreeDrag } from './useTreeDrag';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const page = (id: string) => ({ id, parentId: null, title: id, kind: 'document' }) as PageSummary;
const pages = [page('a'), page('b')];
const rows: TreeRow[] = pages.map((p, i) => ({
  page: p,
  depth: 0,
  index: i + 1,
  count: 2,
  hasChildren: false,
  childCount: 0,
  expanded: false,
}));

function Tree({ onDrop }: { onDrop: () => void }) {
  const scroller = useRef<HTMLDivElement>(null);
  const drag = useTreeDrag(pages, rows, scroller, onDrop);
  return (
    <div ref={scroller} className={drag.draggedId ? 'tree-scroll dragging' : 'tree-scroll'}>
      {rows.map((row) => (
        <div
          key={row.page.id}
          data-tree-id={row.page.id}
          onPointerDown={(e) => drag.onPointerDown(e, row)}
        >
          {row.page.title}
        </div>
      ))}
    </div>
  );
}

let root: Root;
let host: HTMLDivElement;
const scroll = () => host.querySelector('.tree-scroll')!;
/** Appui sur la page « b », puis un déplacement au-delà du seuil : le glisser commence. */
function startDrag() {
  const row = host.querySelector('[data-tree-id="b"]')!;
  act(() => {
    row.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true, clientX: 10, clientY: 40 }));
  });
  act(() => {
    window.dispatchEvent(new MouseEvent('pointermove', { clientX: 10, clientY: 10 }));
  });
  expect(scroll().className).toContain('dragging');
}

beforeEach(() => {
  // jsdom ne place rien : aucune ligne sous le pointeur.
  document.elementFromPoint = () => null;
  host = document.body.appendChild(document.createElement('div'));
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

describe('fin d’un glisser dans l’arbre', () => {
  it('la fenêtre perd la main (autre application au premier plan) : le glisser est annulé', () => {
    const onDrop = vi.fn();
    act(() => root.render(<Tree onDrop={onDrop} />));
    startDrag();
    act(() => {
      window.dispatchEvent(new Event('blur'));
    });
    expect(scroll().className).not.toContain('dragging');
    expect(onDrop).not.toHaveBeenCalled();
  });

  it('l’onglet ou la fenêtre est caché : le glisser est annulé', () => {
    const onDrop = vi.fn();
    act(() => root.render(<Tree onDrop={onDrop} />));
    startDrag();
    const visibility = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden');
    act(() => {
      document.dispatchEvent(new Event('visibilitychange'));
    });
    visibility.mockRestore();
    expect(scroll().className).not.toContain('dragging');
    expect(onDrop).not.toHaveBeenCalled();
  });

  it('Échap annule toujours', () => {
    act(() => root.render(<Tree onDrop={() => {}} />));
    startDrag();
    act(() => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    });
    expect(scroll().className).not.toContain('dragging');
  });
});
