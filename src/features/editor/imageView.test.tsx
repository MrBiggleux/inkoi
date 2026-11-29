// Rendu du bloc image (ADR 0020, lot M1.1) : pièce jointe présente, absente, identifiant invalide,
// et images `data:` / `https:` inchangées.
import { Editor, type JSONContent } from '@tiptap/core';
import { EditorContent } from '@tiptap/react';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { documentExtensions } from './extensions';

// Adresses des pièces jointes : le moteur est remplacé, pour compter ses appels.
const { attachmentUrl } = vi.hoisted(() => ({
  attachmentUrl: vi.fn<(id: string) => Promise<string>>(),
}));
vi.mock('@/lib/attachments', async (original) => ({
  ...(await original<typeof import('@/lib/attachments')>()),
  attachmentUrl,
}));

// React exige ce drapeau pour `act` hors d'une bibliothèque de test.
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const PNG = 'data:image/png;base64,iVBORw0KGgo=';
const address = (id: string) => `asset://localhost/attachments/${id}`;
// Un identifiant neuf par test : le cache des adresses vaut pour toute la séance.
let serial = 0;
const freshId = () => `00000000-0000-4000-8000-${String(++serial).padStart(12, '0')}.png`;

const image = (attrs: Record<string, unknown>): JSONContent => ({ type: 'image', attrs });
const doc = (...content: JSONContent[]): JSONContent => ({ type: 'doc', content });

let host: HTMLDivElement;
let editor: Editor;
let unmount: () => void;

/** Monte l'éditeur sur ce contenu et attend les adresses demandées au moteur. */
async function mount(content: JSONContent) {
  editor = new Editor({ extensions: documentExtensions('page'), content });
  const root = createRoot(host);
  unmount = () => {
    act(() => root.unmount());
    editor.destroy();
  };
  await act(async () => {
    root.render(<EditorContent editor={editor} />);
  });
  // Les adresses arrivent par des promesses : un tour de plus pour les laisser se poser.
  await act(async () => {
    await Promise.resolve();
  });
}

const figures = () => [...host.querySelectorAll<HTMLElement>('.image-block figure')];
const missing = () => host.querySelector<HTMLElement>('.image-missing');
const caption = (figure: HTMLElement = figures()[0]) =>
  figure.querySelector<HTMLInputElement>('.image-caption')!;

beforeEach(() => {
  host = document.createElement('div');
  document.body.appendChild(host);
  attachmentUrl.mockReset();
  attachmentUrl.mockImplementation(async (id) => address(id));
});
afterEach(() => {
  unmount();
  host.remove();
});

describe('bloc image : pièce jointe', () => {
  it('présente : affichée par son adresse, avec légende, largeur et texte de remplacement', async () => {
    const id = freshId();
    await mount(doc(image({ attachment: id, alt: 'Phare', caption: 'Le phare', width: 60 })));
    const [figure] = figures();
    const img = figure.querySelector('img')!;
    expect(img.getAttribute('src')).toBe(address(id));
    expect(img.alt).toBe('Phare');
    expect(figure.className).toBe('sized');
    expect(figure.style.width).toBe('60%');
    expect(caption().value).toBe('Le phare');
    expect(figure.querySelector('.image-resizer')).not.toBeNull();
    expect(missing()).toBeNull();
  });

  it('sans largeur choisie : taille réelle, comme une image du contenu', async () => {
    await mount(doc(image({ attachment: freshId(), alt: 'Vagues' })));
    const [figure] = figures();
    expect(figure.className).toBe('');
    expect(figure.getAttribute('style')).toBeNull();
  });

  it('inconnue du moteur : état lisible, texte de remplacement et légende gardés, nœud intact', async () => {
    attachmentUrl.mockRejectedValue(new Error('invalidAttachment'));
    const attrs = { attachment: freshId(), alt: 'Carte du port', caption: 'La carte', width: 60 };
    await mount(doc(image(attrs)));
    const [figure] = figures();
    expect(figure.querySelector('img')).toBeNull();
    expect(missing()!.textContent).toContain('Image introuvable sur cet appareil.');
    expect(missing()!.textContent).toContain('Carte du port');
    expect(caption().value).toBe('La carte');
    expect(figure.style.width).toBe('60%');
    // Ni zone d'import (qui inviterait à remplacer l'image), ni bloc supprimé.
    expect(host.querySelector('.media-drop')).toBeNull();
    expect(editor.getJSON().content![0].attrs).toMatchObject(attrs);
  });

  it('fichier absent du disque : l’image qui ne se charge pas laisse la place au même état', async () => {
    const id = freshId();
    await mount(doc(image({ attachment: id, alt: 'Phare', caption: 'Le phare' })));
    const img = host.querySelector('img')!;
    act(() => {
      img.dispatchEvent(new Event('error'));
    });
    expect(host.querySelector('img')).toBeNull();
    expect(missing()!.textContent).toContain('Phare');
    expect(caption().value).toBe('Le phare');
    expect(editor.getJSON().content![0].attrs).toMatchObject({ attachment: id });
  });

  it('la légende reste modifiable quand l’image manque', async () => {
    attachmentUrl.mockRejectedValue(new Error('invalidAttachment'));
    const id = freshId();
    await mount(doc(image({ attachment: id, caption: 'Avant' })));
    const input = caption();
    act(() => {
      // Astuce React : un champ contrôlé ne voit une saisie simulée que par le « setter » natif.
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(
        input,
        'Après',
      );
      input.dispatchEvent(new Event('input', { bubbles: true }));
    });
    expect(editor.getJSON().content![0].attrs).toMatchObject({ attachment: id, caption: 'Après' });
  });

  it('identifiant invalide : jamais demandé au moteur, état « introuvable »', async () => {
    await mount(doc(image({ attachment: '../../secret.png', alt: 'Piège' })));
    expect(attachmentUrl).not.toHaveBeenCalled();
    expect(host.querySelector('img')).toBeNull();
    expect(missing()!.textContent).toContain('Piège');
    expect(editor.getJSON().content![0].attrs).toMatchObject({ attachment: '../../secret.png' });
  });

  it('pièce jointe et adresse : la pièce jointe d’abord, l’adresse si elle manque', async () => {
    const [present, absent] = [freshId(), freshId()];
    attachmentUrl.mockImplementation(async (id) => {
      if (id === absent) throw new Error('invalidAttachment');
      return address(id);
    });
    await mount(
      doc(image({ attachment: present, src: PNG }), image({ attachment: absent, src: PNG })),
    );
    const sources = figures().map((f) => f.querySelector('img')!.getAttribute('src'));
    expect(sources).toEqual([address(present), PNG]);
    expect(missing()).toBeNull();
  });

  it('une seule demande d’adresse par pièce jointe et par séance', async () => {
    const id = freshId();
    const content = doc(image({ attachment: id }), image({ attachment: id, width: 40 }));
    await mount(content);
    expect(attachmentUrl).toHaveBeenCalledTimes(1);
    expect(figures().map((f) => f.querySelector('img')!.getAttribute('src'))).toEqual([
      address(id),
      address(id),
    ]);
    // Page rouverte : l'adresse est connue, aucune requête ne repart.
    unmount();
    attachmentUrl.mockClear();
    await mount(content);
    expect(figures().map((f) => f.querySelector('img')?.getAttribute('src'))).toEqual([
      address(id),
      address(id),
    ]);
    expect(attachmentUrl).not.toHaveBeenCalled();
  });
});

describe('bloc image : pages existantes (inchangé)', () => {
  it.each([
    ['data:', PNG],
    ['https:', 'https://exemple.org/photo.jpg'],
  ])('%s : affichée comme avant, sans rien demander au moteur', async (_, src) => {
    await mount(doc(image({ src, alt: 'Schéma', caption: 'Le schéma', width: 60 })));
    const [figure] = figures();
    const img = figure.querySelector('img')!;
    expect(img.getAttribute('src')).toBe(src);
    expect(img.alt).toBe('Schéma');
    expect(figure.className).toBe('sized');
    expect(figure.style.width).toBe('60%');
    expect(caption().value).toBe('Le schéma');
    expect(figure.querySelector('.image-resizer')).not.toBeNull();
    expect(attachmentUrl).not.toHaveBeenCalled();
    // Une image du contenu qui ne se charge pas reste un `<img>` (texte de remplacement du navigateur).
    act(() => {
      img.dispatchEvent(new Event('error'));
    });
    expect(host.querySelector('img')).not.toBeNull();
    expect(missing()).toBeNull();
  });

  it('bloc image vide : la zone d’import, comme avant', async () => {
    await mount(doc(image({ src: null })));
    expect(host.querySelector('.media-drop')).not.toBeNull();
    expect(figures()).toEqual([]);
    expect(attachmentUrl).not.toHaveBeenCalled();
  });
});
