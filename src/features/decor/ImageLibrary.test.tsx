// « Mes images » du sélecteur de décorations (#663) : bibliothèque d'avant gardée, filtre par
// étiquette et par recherche, grille virtualisée, clavier et focus, collection renommée ou
// retirée, aperçu d'un import.
import { strToU8, zipSync } from 'fflate';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// Astuce Vitest : `vi.mock` remonte en tête de fichier ; ce qu'il lit doit remonter avec lui.
const settings = vi.hoisted(() => new Map<string, unknown>());
/** Pièces jointes pas encore arrivées d'un autre appareil : le moteur ne donne pas d'adresse. */
const missing = vi.hoisted(() => new Set<string>());
vi.mock('@/lib/backend', async () => {
  const { refusingEngine } = await import('@/test/engineSettings');
  return {
    backend: {
      ...refusingEngine(settings),
      saveAttachment: vi.fn(async () => 'nouvelle.png'),
    },
  };
});
// Adresses des vignettes : `attachments.ts` charge le moteur par un `import()` que le moteur
// simulé ci-dessus ne remplace pas ; elles se simulent donc ici.
vi.mock('@/lib/attachments', async (original) => ({
  ...(await original<typeof import('@/lib/attachments')>()),
  attachmentUrl: async (id: string) => {
    if (missing.has(id)) throw { code: 'invalidAttachment', subject: id };
    return `blob:${id}`;
  },
}));
vi.mock('@/bestiaire/confirm', () => ({ askConfirm: vi.fn(async () => true) }));

import { askConfirm } from '@/bestiaire/confirm';
import { useLanguageStore } from '@/store/language';
import { attachmentsArrived } from '@/lib/useAttachmentUrl';
import { useDecorLibrary } from '@/store/decorLibrary';
import { MAX_LIBRARY_IMAGES, type LibraryImage } from './collections';
import { ImageLibrary } from './ImageLibrary';
import { useDecorImport } from './importJob';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

/** Bibliothèque de la forme du cas réel, plus une image d'avant les collections. */
function stickers(): LibraryImage[] {
  const images: LibraryImage[] = [{ id: 'seule.png', name: 'Fougère', kind: 'png' }];
  for (const color of ['Bleu', 'Jaune'])
    for (const type of ['Formes', 'Numéros'])
      for (let i = 1; i <= 2; i++)
        images.push({
          id: `${color}-${type}-${i}.png`,
          name: `${type} ${color} ${i}`,
          kind: 'png',
          collection: 'Stickers',
          tags: ['Stickers', color, type],
          origin: 'files',
        });
  return images;
}

let host: HTMLDivElement;
let unmount: () => void;
const onChoose = vi.fn();
const restore: (() => void)[] = [];

/** jsdom ne calcule aucune mise en page : la grille reçoit une taille pour se dessiner. */
function layout() {
  for (const key of ['offsetHeight', 'offsetWidth', 'clientHeight', 'clientWidth'] as const) {
    const before = Object.getOwnPropertyDescriptor(HTMLElement.prototype, key);
    Object.defineProperty(HTMLElement.prototype, key, { configurable: true, get: () => 600 });
    restore.push(() => before && Object.defineProperty(HTMLElement.prototype, key, before));
  }
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
}

async function show(images: LibraryImage[]) {
  settings.set('decor.library', images);
  useDecorLibrary.setState({ images: [], loaded: false });
  await useDecorLibrary.getState().load();
  host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  unmount = () => act(() => root.unmount());
  await act(async () => root.render(<ImageLibrary onChoose={onChoose} />));
  await settle();
}

const settle = () => act(async () => new Promise((resolve) => setTimeout(resolve, 0)));
const q = <T extends HTMLElement = HTMLElement>(selector: string) =>
  document.querySelector<T>(selector)!;
const all = (selector: string) => [...document.querySelectorAll<HTMLElement>(selector)];
const names = () =>
  all('.decor-library-item .decor-choice span:last-child').map((n) => n.textContent);
/** Texte sans les espaces insécables des nombres (« 5 000 »). */
const text = (selector: string) => q(selector).textContent!.replace(/[\u202f\u00a0]/g, ' ');
const chips = () => all('.decor-library-tags .chip').map((n) => n.textContent);
const button = (label: string) =>
  all('button').find((b) => (b.getAttribute('aria-label') ?? b.textContent)?.trim() === label)!;
const click = (el: HTMLElement) => act(async () => el.click());
const key = (el: HTMLElement, name: string) =>
  act(async () => {
    el.dispatchEvent(new KeyboardEvent('keydown', { key: name, bubbles: true }));
    await new Promise((resolve) => requestAnimationFrame(() => resolve(null)));
  });
/** Saisie dans un champ contrôlé par React. */
const type = (input: HTMLInputElement, value: string) =>
  act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, value);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });

beforeEach(() => {
  useLanguageStore.setState({ language: 'fr' });
  layout();
  settings.clear();
  missing.clear();
  onChoose.mockClear();
  useDecorImport.setState({ phase: 'idle', plan: null, estimate: null, report: null });
});

afterEach(() => {
  unmount();
  host.remove();
  restore.splice(0).forEach((undo) => undo());
  vi.unstubAllGlobals();
});

describe('Mes images', () => {
  it('montre en attente une image reçue avant son fichier, sans la laisser poser (#665)', async () => {
    missing.add('distante.png');
    await show([
      { id: 'ici.png', name: 'Fougère', kind: 'png' },
      { id: 'distante.png', name: 'Étoile', kind: 'png' },
    ]);
    const tile = () => all('.decor-library-item .decor-choice')[1];
    // Le refus du moteur arrive après le premier dessin.
    await vi.waitFor(() => expect(tile().getAttribute('aria-disabled')).toBe('true'));
    expect(tile().getAttribute('aria-label')).toBe(
      '« Étoile » : pas encore arrivée de l’autre appareil',
    );
    expect(tile().querySelector('.decor-art-pending')).not.toBeNull();
    await click(tile());
    expect(onChoose).not.toHaveBeenCalled();
    // Toujours dans la bibliothèque : rien ne l'a retirée.
    expect(names()).toEqual(['Fougère', 'Étoile']);
    // Le fichier arrive (passage de synchronisation) : la vignette se recharge et se pose.
    missing.clear();
    await act(async () => attachmentsArrived());
    await settle();
    expect(tile().hasAttribute('aria-disabled')).toBe(false);
    expect(tile().querySelector('img')?.getAttribute('src')).toBe('blob:distante.png');
    await click(tile());
    expect(onChoose).toHaveBeenCalledWith('distante.png');
  });

  it('montre en attente une image dont le fichier ne se lit pas encore', async () => {
    await show([{ id: 'ici.png', name: 'Fougère', kind: 'png' }]);
    const tile = () => all('.decor-library-item .decor-choice')[0];
    await act(async () => tile().querySelector('img')!.dispatchEvent(new Event('error')));
    expect(tile().getAttribute('aria-disabled')).toBe('true');
    await act(async () => attachmentsArrived());
    await settle();
    expect(tile().querySelector('img')).not.toBeNull();
    expect(tile().hasAttribute('aria-disabled')).toBe(false);
  });

  it('dit quand la réunion des appareils dépasse le plafond, sans rien couper', async () => {
    const many = Array.from({ length: MAX_LIBRARY_IMAGES + 3 }, (_, i) => ({
      id: `${i}.png`,
      name: `Image ${i}`,
      kind: 'png' as const,
    }));
    await show(many);
    expect(useDecorLibrary.getState().images).toHaveLength(MAX_LIBRARY_IMAGES + 3);
    expect(text('.decor-library-count')).toBe('5 003 images');
    expect(document.body.textContent).toContain('au-delà des');
  });

  it('montre telle quelle une bibliothèque d’avant les collections', async () => {
    await show([
      { id: 'a.png', name: 'Fougère', kind: 'png' },
      { id: 'b.svg', name: 'Étoile', kind: 'svg' },
    ]);
    expect(names()).toEqual(['Fougère', 'Étoile']);
    // Ni collection ni étiquette : pas de filtre à montrer.
    expect(q('.decor-library-collection')).toBeNull();
    expect(chips()).toEqual([]);
    await click(all('.decor-library-item .decor-choice')[1]);
    expect(onChoose).toHaveBeenCalledWith('b.svg');
  });

  it('filtre par étiquette, puis par recherche sans accents ni casse', async () => {
    await show(stickers());
    expect(q('.decor-library-count').textContent).toBe('9 images');
    expect(chips()).toEqual(['Bleu 4', 'Formes 4', 'Jaune 4', 'Numéros 4', 'Stickers 8']);
    await click(all('.decor-library-tags .chip')[0]);
    expect(names()).toEqual(['Formes Bleu 1', 'Formes Bleu 2', 'Numéros Bleu 1', 'Numéros Bleu 2']);
    // « Jaune » n'affine plus rien : la pastille s'en va ; « Bleu », choisie, reste.
    expect(chips()).toEqual(['Bleu 4', 'Formes 2', 'Numéros 2']);
    expect(all('.decor-library-tags .chip')[0].getAttribute('aria-pressed')).toBe('true');
    await type(q<HTMLInputElement>('.decor-library-search'), 'NUMERO');
    await settle();
    expect(names()).toEqual(['Numéros Bleu 1', 'Numéros Bleu 2']);
    expect(q('.decor-library-count').textContent).toBe('2 images');
    await type(q<HTMLInputElement>('.decor-library-search'), 'introuvable');
    await settle();
    expect(q('.decor-library-count').textContent).toBe('Aucune image ne correspond.');
  });

  it('se parcourt au clavier, et Suppr retire l’image sans perdre le focus', async () => {
    await show(stickers());
    const tiles = () => all('.decor-library-item .decor-choice');
    // Une seule vignette dans l'ordre de tabulation.
    expect(tiles().filter((tile) => tile.tabIndex === 0)).toHaveLength(1);
    tiles()[0].focus();
    await key(tiles()[0], 'ArrowRight');
    expect(document.activeElement).toBe(tiles()[1]);
    // Fin : la dernière vignette de la rangée (cinq colonnes dans 600 px).
    await key(tiles()[1], 'End');
    expect(document.activeElement?.textContent).toBe('Numéros Bleu 2');
    // Flèche bas : la vignette du dessous, s'il y en a une.
    await key(tiles()[4], 'ArrowLeft');
    await key(tiles()[3], 'ArrowDown');
    expect(document.activeElement?.textContent).toBe('Numéros Jaune 2');
    await key(tiles()[8], 'ArrowUp');
    await key(tiles()[3], 'ArrowRight');
    await key(tiles()[4], 'Delete');
    expect(names()).not.toContain('Numéros Bleu 2');
    expect(useDecorLibrary.getState().images).toHaveLength(8);
    // Le focus passe à la vignette qui prend la place, jamais à la page.
    expect(document.activeElement).toBe(tiles()[4]);
    expect(document.activeElement?.textContent).toBe('Formes Jaune 1');
  });

  it('ne monte que les vignettes visibles d’une bibliothèque pleine', async () => {
    await show(
      Array.from({ length: MAX_LIBRARY_IMAGES }, (_, i) => ({
        id: `${i}.png`,
        name: `Image ${i}`,
        kind: 'png' as const,
        collection: 'Stickers',
        tags: [i % 2 ? 'Bleu' : 'Jaune'],
      })),
    );
    expect(text('.decor-library-count')).toBe('5 000 images');
    expect(all('.decor-library-item').length).toBeLessThan(80);
    await click(all('.decor-library-tags .chip')[0]);
    expect(text('.decor-library-count')).toBe('2 500 images');
    expect(all('.decor-library-item').length).toBeLessThan(80);
  });

  it('renomme une collection', async () => {
    await show(stickers());
    // La collection se choisit dans la liste ; ici, par un import qui vient de finir.
    await act(async () =>
      useDecorImport.setState({
        report: { collection: 'Stickers', added: 8, duplicates: 0, failed: 0, cancelled: false },
      }),
    );
    expect(q('.decor-library-count').textContent).toBe('8 images');
    await click(button('Renommer la collection « Stickers »'));
    // La fenêtre donne le focus à son champ à l'image suivante.
    await act(async () => new Promise<void>((resolve) => requestAnimationFrame(() => resolve())));
    const input = q<HTMLInputElement>('.modal input.input:not([type=search])');
    expect(document.activeElement).toBe(input);
    await type(input, '  Pastels  ');
    await click(button('Renommer'));
    const collections = new Set(useDecorLibrary.getState().images.map((i) => i.collection));
    expect(collections).toEqual(new Set([undefined, 'Pastels']));
    expect(button('Retirer la collection « Pastels »')).toBeTruthy();
    expect(q('.decor-library-count').textContent).toBe('8 images');
  });

  it('retire une collection entière après confirmation : seules ses images quittent la bibliothèque', async () => {
    await show(stickers());
    await act(async () =>
      useDecorImport.setState({
        report: { collection: 'Stickers', added: 8, duplicates: 0, failed: 0, cancelled: false },
      }),
    );
    await click(button('Retirer la collection « Stickers »'));
    await settle();
    expect(vi.mocked(askConfirm)).toHaveBeenCalledWith(
      expect.objectContaining({
        title: 'Retirer « Stickers » ?',
        message:
          'Ses 8 images quittent la bibliothèque. Les décorations déjà posées sur vos pages restent.',
      }),
    );
    expect(useDecorLibrary.getState().images.map((i) => i.id)).toEqual(['seule.png']);
    expect(settings.get('decor.library')).toEqual([
      { id: 'seule.png', name: 'Fougère', kind: 'png' },
    ]);
    expect(names()).toEqual(['Fougère']);
    // Le focus ne retombe pas sur la page.
    expect(document.activeElement).toBe(q('.decor-library-search'));
  });
});

describe('aperçu d’un import', () => {
  const png = (content: string) =>
    new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, ...strToU8(content)]);
  const zip = () =>
    new File(
      [
        zipSync({
          'Lot_1-Bleu/Planche.png': png('p'.repeat(5000)),
          'Lot_1-Bleu/1-Bleu_Formes/a.png': png('a'),
          'Lot_1-Bleu/1-Bleu_Formes/b.png': png('b'),
          'Lot_1-Bleu/1-Bleu_Icones/c.png': png('c'),
        }) as Uint8Array<ArrayBuffer>,
      ],
      'Lot_Bleu.zip',
    );
  const rows = () =>
    all('.decor-import-group').map((row) => [
      row.querySelector('.decor-import-folder')!.textContent,
      row.querySelector<HTMLInputElement>('input')!.checked,
    ]);

  it('liste les dossiers, décoche les planches, et dit le nombre d’images retenues', async () => {
    await show(stickers());
    await act(async () => useDecorImport.getState().choose([zip()]));
    expect(rows()).toEqual([
      ['Lot_1-Bleu', false],
      ['Lot_1-Bleu/1-Bleu_Formes', true],
      ['Lot_1-Bleu/1-Bleu_Icones', true],
    ]);
    // Le nom proposé, modifiable, et les collections déjà là en suggestions.
    const name = q<HTMLInputElement>('#decor-import-name');
    expect(name.value).toBe('Lot Bleu');
    expect(document.activeElement).toBe(name);
    expect(q('.decor-import-summary').textContent).toContain('3 images retenues sur 4');
    expect(button('Importer 3 images').hasAttribute('disabled')).toBe(false);
    // Tout décocher : rien à importer.
    await click(all('.decor-import-group input')[1]);
    await click(all('.decor-import-group input')[2]);
    expect(q('.decor-import-summary').textContent).toContain('0 image retenue sur 4');
    expect(button('Importer 0 image').hasAttribute('disabled')).toBe(true);
    // Annuler rend la bibliothèque, le focus dans son champ de recherche.
    await click(button('Annuler'));
    expect(useDecorImport.getState().phase).toBe('idle');
    expect(document.activeElement).toBe(q('.decor-library-search'));
  });

  it('au-dessus du plafond, le dit et n’importe pas : l’utilisateur réduit son choix', async () => {
    await show(
      Array.from({ length: MAX_LIBRARY_IMAGES - 2 }, (_, i) => ({
        id: `${i}.png`,
        name: `Image ${i}`,
        kind: 'png' as const,
      })),
    );
    await act(async () => useDecorImport.getState().choose([zip()]));
    expect(q('.decor-import-warning').textContent).toContain(
      '3 images sont cochées, mais la bibliothèque ne peut plus en recevoir que 2',
    );
    expect(button('Importer 3 images').hasAttribute('disabled')).toBe(true);
    await click(all('.decor-import-group input')[2]);
    expect(document.querySelector('.decor-import-warning')).toBeNull();
    expect(button('Importer 2 images').hasAttribute('disabled')).toBe(false);
  });

  it('reste utilisable avec des centaines de dossiers : recherche, tout cocher, tout décocher', async () => {
    const files: Record<string, Uint8Array> = {};
    for (let i = 0; i < 300; i++) files[`Cliparts/Theme_${i}/image.png`] = png(`image ${i}`);
    await show([]);
    await act(async () =>
      useDecorImport
        .getState()
        .choose([new File([zipSync(files) as Uint8Array<ArrayBuffer>], 'Cliparts.zip')]),
    );
    expect(all('.decor-import-group')).toHaveLength(300);
    expect(q('.decor-import-summary').textContent).toContain('300 images retenues sur 300');
    await click(button('Tout décocher'));
    expect(q('.decor-import-summary').textContent).toContain('0 image retenue sur 300');
    await type(q<HTMLInputElement>('.decor-import-tools .input'), 'theme_12');
    // « Theme_12 », et « Theme_120 » à « Theme_129 ».
    expect(all('.decor-import-group')).toHaveLength(11);
    await click(button('Tout cocher'));
    expect(q('.decor-import-summary').textContent).toContain('11 images retenues sur 300');
  });
});
