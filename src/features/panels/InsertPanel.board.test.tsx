// Onglet « Insérer » devant un tableau blanc (ADR 0023 § 7, lots W1.3 et W1.4) : il propose ce qui
// se pose sur un tableau, à la place des blocs d'un document, et seulement devant ce tableau ;
// puis la bibliothèque de formes des diagrammes, chargée à la demande.
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SHAPE_DRAG_TYPE } from '@/features/diagram/library';
import { clearActiveBoard, useActiveBoard } from '@/features/whiteboard/activeBoard';
import { useWorkspace } from '@/store/workspace';
import { InsertPanel } from './InsertPanel';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let host: HTMLDivElement;
let root: Root;
const insert = vi.fn();
const pickImage = vi.fn();

const items = () => [...host.querySelectorAll<HTMLButtonElement>('button.insert-item')];
const titles = () => items().map((item) => item.querySelector('strong')!.textContent);
/** Attend la bibliothèque de formes, chargée à la demande (`React.lazy`). */
const library = async () => {
  for (let n = 0; n < 50 && !host.querySelector('.dg-palette'); n++)
    await act(async () => new Promise((resolve) => setTimeout(resolve, 10)));
};
const shapeTile = (label: string) =>
  [...host.querySelectorAll<HTMLButtonElement>('.dg-palette-item')].find(
    (tile) => tile.getAttribute('aria-label') === label,
  );
const open = (pageId: string, locked = false) =>
  act(() => {
    useActiveBoard.setState({ pageId, locked, insert, pickImage });
    useWorkspace.setState({ currentId: 'tableau' });
  });

beforeEach(async () => {
  insert.mockClear();
  pickImage.mockClear();
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
  await act(async () => root.render(<InsertPanel />));
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  clearActiveBoard('tableau');
  clearActiveBoard('autre');
  useWorkspace.setState({ currentId: null });
});

describe('onglet Insérer devant un tableau blanc', () => {
  it('sans tableau ouvert, c’est le panneau des documents', () => {
    expect(items()).toEqual([]);
    expect(host.textContent).toContain('Ouvrez un document pour y insérer des blocs.');
  });

  it('propose post-it, texte, cadre et image, puis la bibliothèque de formes', async () => {
    open('tableau');
    expect(host.textContent).not.toContain('Ouvrez un document');
    expect(titles()).toEqual(['Post-it', 'Texte', 'Cadre', 'Image']);
    // La bibliothèque des diagrammes, chargée à la demande : recherche, catégories, vignettes.
    await library();
    const palette = host.querySelector('.dg-palette.embedded')!;
    expect(palette.getAttribute('aria-label')).toBe('Bibliothèque de formes');
    expect(shapeTile('Ajouter : Rectangle')).toBeDefined();
    expect(shapeTile('Ajouter : Début / fin')).toBeDefined();
    // Dans un panneau, elle ne se replie pas et n'affiche pas de phrase d'aide en permanence.
    expect(host.querySelector('.dg-palette-hint')).toBeNull();
    expect(host.querySelector('[aria-label="Masquer la bibliothèque"]')).toBeNull();
  });

  it('une forme de la bibliothèque : un clic la pose, un glisser porte son identifiant', async () => {
    open('tableau');
    await library();
    act(() => shapeTile('Ajouter : Étoile')!.click());
    expect(insert.mock.calls).toEqual([[{ shape: 'star' }]]);
    const tile = shapeTile('Ajouter : Losange (décision)')!;
    expect(tile.draggable).toBe(true);
    const carried: Record<string, string> = {};
    const start = new Event('dragstart', { bubbles: true, cancelable: true });
    Object.defineProperty(start, 'dataTransfer', {
      value: { setData: (type: string, value: string) => void (carried[type] = value) },
    });
    act(() => void tile.dispatchEvent(start));
    expect(carried).toEqual({ [SHAPE_DRAG_TYPE]: 'diamond' });
  });

  it('la recherche de la bibliothèque trouve une forme par son nom', async () => {
    open('tableau');
    await library();
    const search = host.querySelector<HTMLInputElement>('.dg-palette-search input')!;
    const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
    act(() => {
      set.call(search, 'serveur de base');
      search.dispatchEvent(new Event('input', { bubbles: true }));
    });
    expect(
      [...host.querySelectorAll('.dg-palette-item')].map((b) => b.getAttribute('aria-label')),
    ).toEqual(['Ajouter : Serveur de base de données']);
  });

  it('un clic demande au tableau de poser l’objet ; l’image ouvre le choix d’un fichier', () => {
    open('tableau');
    const click = (title: string) =>
      act(() =>
        items()
          .find((item) => item.querySelector('strong')!.textContent === title)!
          .click(),
      );
    click('Post-it');
    click('Cadre');
    expect(insert.mock.calls).toEqual([['note'], ['frame']]);
    click('Image');
    expect(pickImage).toHaveBeenCalledTimes(1);
  });

  it('flèches : d’un élément à l’autre', () => {
    open('tableau');
    act(() => items()[0].focus());
    const event = new KeyboardEvent('keydown', {
      key: 'ArrowDown',
      bubbles: true,
      cancelable: true,
    });
    act(() => void items()[0].dispatchEvent(event));
    expect(event.defaultPrevented).toBe(true);
    expect(document.activeElement).toBe(items()[1]);
  });

  it('un tableau ouvert dans un autre onglet ne change rien ici', () => {
    open('autre');
    expect(items()).toEqual([]);
  });

  it('tableau en lecture seule : rien ne s’y pose, et le panneau le dit', () => {
    open('tableau', true);
    expect(items()).toEqual([]);
    expect(host.textContent).toContain('rien ne s’y pose encore');
  });
});
