// Dépôts sur un portfolio : une adresse ou un fichier venus d'ailleurs (navigateur, Finder) y
// entrent, l'image du visualiseur tirée et lâchée sur elle-même n'y ajoute pas de copie. Son
// adresse (`text/uri-list`, tous moteurs) en ajoutait une, et son fichier (`Files`, WebKit) aussi.
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { backend } from '@/lib/backend';
import { dragEvent } from '@/test/dragEvents';
import { PortfolioView } from './PortfolioView';

// Un fichier déposé devient un élément sans passer par le moteur (vignette, pièce jointe).
const { itemsFromFiles } = vi.hoisted(() => ({
  itemsFromFiles: vi.fn(async (files: readonly File[]) =>
    files.map((f, i) => ({
      id: `fichier-${i}`,
      kind: 'image',
      title: f.name,
      tags: [],
      addedAt: '2026-12-07T10:00:00.000Z',
    })),
  ),
}));
vi.mock('./media', async (original) => ({
  ...(await original<typeof import('./media')>()),
  itemsFromFiles,
}));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const PHOTO = 'https://exemple.test/photo.png';

const drag = dragEvent;

const settle = () => act(async () => new Promise((resolve) => setTimeout(resolve, 0)));
const cards = () => host.querySelectorAll('.pf-card').length;

let host: HTMLDivElement;
let root: Root;

beforeEach(async () => {
  itemsFromFiles.mockClear();
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
  const created = await backend.createPage({ parentId: null, title: 'Photos', kind: 'portfolio' });
  const page = await backend.updatePage(created.id, {
    content: {
      schema: 1,
      layout: 'grid',
      sort: 'manual',
      items: [
        {
          id: 'photo',
          kind: 'image',
          title: 'Photo',
          tags: [],
          url: PHOTO,
          addedAt: '2026-12-01T10:00:00.000Z',
        },
      ],
    },
  });
  await act(async () => root.render(<PortfolioView page={page} />));
});

afterEach(async () => {
  // Un glisser laissé en cours par un essai ne doit pas déborder sur le suivant.
  document.dispatchEvent(new Event('pointerdown'));
  act(() => root.unmount());
  host.remove();
  await settle();
});

/** Ouvre la photo dans le visualiseur et rend son image. */
function openViewer() {
  act(() => host.querySelector<HTMLButtonElement>('.pf-card')!.click());
  const image = document.querySelector<HTMLImageElement>('.pf-viewer .pf-viewer-image');
  expect(image?.getAttribute('src')).toBe(PHOTO);
  return image!;
}

describe('dépôts sur un portfolio', () => {
  it("l'image du visualiseur lâchée sur elle-même n'ajoute pas de copie par son adresse", async () => {
    expect(cards()).toBe(1);
    const image = openViewer();
    // Ce que Chromium y met : l'adresse de l'image.
    drag('dragstart', image);
    drag('dragover', image, { url: PHOTO });
    drag('drop', image, { url: PHOTO });
    drag('dragend', image);
    await settle();
    expect(cards()).toBe(1);
  });

  it("l'image du visualiseur lâchée sur elle-même n'ajoute pas de copie par son fichier", async () => {
    const image = openViewer();
    // Ce que WebKit y met : l'image elle-même, et son adresse.
    const file = new File(['png'], 'photo.png', { type: 'image/png' });
    drag('dragstart', image);
    drag('dragover', image, { url: PHOTO, files: [file] });
    drag('drop', image, { url: PHOTO, files: [file] });
    drag('dragend', image);
    await settle();
    expect(itemsFromFiles).not.toHaveBeenCalled();
    expect(cards()).toBe(1);
  });

  it('un fichier venu du Finder est ajouté, comme avant', async () => {
    const zone = host.querySelector('.pf')!;
    const file = new File(['png'], 'vacances.png', { type: 'image/png' });
    drag('dragover', zone, { files: [file] });
    drag('drop', zone, { files: [file] });
    await settle();
    expect(itemsFromFiles).toHaveBeenCalledTimes(1);
    expect(cards()).toBe(2);
  });

  it('une adresse venue du navigateur est ajoutée, comme avant', async () => {
    const zone = host.querySelector('.pf')!;
    const over = drag('dragover', zone, { url: 'https://exemple.test/autre.png' });
    expect(over.defaultPrevented).toBe(true);
    const drop = drag('drop', zone, { url: 'https://exemple.test/autre.png' });
    await settle();
    expect(drop.defaultPrevented).toBe(true);
    expect(cards()).toBe(2);
  });
});
