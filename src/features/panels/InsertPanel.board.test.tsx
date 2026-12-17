// Onglet « Insérer » devant un tableau blanc (ADR 0023 § 7, lot W1.3) : il propose ce qui se
// pose sur un tableau, à la place des blocs d'un document, et seulement devant ce tableau.
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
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

  it('propose post-it, texte, cadre, formes de base et image', () => {
    open('tableau');
    expect(host.textContent).not.toContain('Ouvrez un document');
    expect(titles()).toEqual([
      'Post-it',
      'Texte',
      'Cadre',
      'Rectangle',
      'Rectangle arrondi',
      'Ellipse',
      'Losange',
      'Triangle',
      'Hexagone',
      'Étoile',
      'Nuage',
      'Image',
    ]);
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
    click('Étoile');
    expect(insert.mock.calls).toEqual([['note'], ['frame'], [{ shape: 'star' }]]);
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
