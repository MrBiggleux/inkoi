// Image déposée dans l'onglet « Importer » d'une couverture : un fichier venu du Finder devient la
// couverture, une image tirée dans la fenêtre ne l'est jamais (WebKit y met l'image en `Files`).
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { PageCover as Cover } from '@/lib/types';
import { dragFromApp, dropFromOutside } from '@/test/dragEvents';
import { CoverPicker } from './PageCover';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const photo = () => new File(['png'], 'photo.png', { type: 'image/png' });
const settle = () => act(async () => new Promise((resolve) => setTimeout(resolve, 0)));

let host: HTMLDivElement;
let root: Root;
let saveImage: ReturnType<typeof vi.fn<(file: Blob) => Promise<string>>>;
let onPick: ReturnType<typeof vi.fn<(cover: Cover | null) => void>>;

beforeEach(() => {
  saveImage = vi.fn(async () => 'data:image/png;base64,AA==');
  onPick = vi.fn<(cover: Cover | null) => void>();
  host = document.createElement('div');
  document.body.append(host);
  const anchor = host.appendChild(document.createElement('button'));
  root = createRoot(host.appendChild(document.createElement('div')));
  act(() =>
    root.render(
      <CoverPicker
        anchor={anchor}
        current={null}
        onClose={() => {}}
        onPick={onPick}
        saveImage={saveImage}
      />,
    ),
  );
  // Onglet « Importer ».
  act(() => document.querySelectorAll<HTMLButtonElement>('.cover-tabs [role="tab"]')[1].click());
});

afterEach(() => {
  // Un glisser laissé en cours par un essai ne doit pas déborder sur le suivant.
  document.dispatchEvent(new Event('pointerdown'));
  act(() => root.unmount());
  host.remove();
});

const zone = () => document.querySelector('.cover-drop')!;

describe("dépôt d'une image de couverture", () => {
  it('une image venue du Finder devient la couverture', async () => {
    dropFromOutside(zone(), [photo()]);
    await settle();
    expect(saveImage).toHaveBeenCalledTimes(1);
    expect(onPick).toHaveBeenCalledWith(expect.objectContaining({ type: 'image' }));
  });

  it("une image tirée dans la fenêtre n'est pas importée", async () => {
    const image = document.body.appendChild(document.createElement('img'));
    dragFromApp(image, zone(), [photo()]);
    await settle();
    expect(saveImage).not.toHaveBeenCalled();
    expect(onPick).not.toHaveBeenCalled();
    image.remove();
  });
});
