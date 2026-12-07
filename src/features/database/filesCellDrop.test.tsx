// Cellule « Fichiers et médias » : un fichier venu du Finder s'y ajoute, une image tirée dans la
// fenêtre jamais (WebKit y met l'image en `Files`). Deux zones de dépôt : la cellule et sa liste.
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AttachmentRef } from '@/lib/attachments';
import { dragFromApp, dropFromOutside } from '@/test/dragEvents';
import { FilesCell } from './FilesCell';
import type { FileRef } from './model';

const { saveAttachment } = vi.hoisted(() => ({
  saveAttachment: vi.fn(async (file: File): Promise<AttachmentRef> => ({
    id: `piece-${file.name}`,
    name: file.name,
    mime: file.type,
    size: file.size,
  })),
}));
vi.mock('@/lib/attachments', async (original) => ({
  ...(await original<typeof import('@/lib/attachments')>()),
  saveAttachment,
}));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const photo = () => new File(['png'], 'photo.png', { type: 'image/png' });
const settle = () => act(async () => new Promise((resolve) => setTimeout(resolve, 0)));

let host: HTMLDivElement;
let root: Root;
let onChange: ReturnType<typeof vi.fn<(next: FileRef[]) => void>>;

beforeEach(() => {
  saveAttachment.mockClear();
  onChange = vi.fn<(next: FileRef[]) => void>();
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
  act(() =>
    root.render(
      <FilesCell value={[]} readOnly={false} compact={false} label="Pièces" onChange={onChange} />,
    ),
  );
});

afterEach(() => {
  document.dispatchEvent(new Event('pointerdown'));
  act(() => root.unmount());
  host.remove();
});

const cell = () => host.querySelector('.cell-files')!;
/** Ouvre la liste des fichiers de la cellule, avec sa zone de dépôt. */
function list() {
  act(() => host.querySelector<HTMLButtonElement>('.cell-files')!.click());
  return document.querySelector('.files-drop')!;
}

describe('dépôts sur une cellule de fichiers', () => {
  it.each([
    ['la cellule', cell],
    ['sa liste', list],
  ])('un fichier venu du Finder est ajouté sur %s', async (_, zone) => {
    dropFromOutside(zone(), [photo()]);
    await settle();
    expect(saveAttachment).toHaveBeenCalledTimes(1);
    expect(onChange).toHaveBeenCalledWith([expect.objectContaining({ name: 'photo.png' })]);
  });

  it.each([
    ['la cellule', cell],
    ['sa liste', list],
  ])("une image tirée dans la fenêtre n'est pas ajoutée sur %s", async (_, zone) => {
    const image = document.body.appendChild(document.createElement('img'));
    dragFromApp(image, zone(), [photo()]);
    await settle();
    expect(saveAttachment).not.toHaveBeenCalled();
    expect(onChange).not.toHaveBeenCalled();
    image.remove();
  });
});
