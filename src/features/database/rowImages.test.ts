// Images d'une ligne (ADR 0020 et 0021) : toujours en pièces jointes, jamais en `data:`.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const saved: File[] = [];
vi.mock('@/lib/attachments', () => ({
  saveAttachment: vi.fn(async (file: File) => {
    saved.push(file);
    return { id: `piece-${saved.length}.${file.name.split('.').pop()}`, name: file.name };
  }),
}));
// Pas de canevas sous jsdom : la réduction rend une petite image déjà prête.
vi.mock('@/lib/files', async (original) => ({
  ...(await original<typeof import('@/lib/files')>()),
  imageToDataUrl: vi.fn(async () => 'data:image/jpeg;base64,/9j/4AAQ'),
}));

import { saveRowCoverImage, storedRowIcon } from './rowImages';

beforeEach(() => {
  saved.length = 0;
  // Aucune lecture par le réseau : `fetch` d'une `data:` serait refusé dans l'application.
  vi.stubGlobal(
    'fetch',
    vi.fn(() => Promise.reject(new Error('fetch interdit ici'))),
  );
});
afterEach(() => {
  vi.unstubAllGlobals();
});

describe('images d’une ligne', () => {
  it('la couverture importée est réduite puis enregistrée en pièce jointe', async () => {
    const id = await saveRowCoverImage(new Blob(['photo'], { type: 'image/png' }));
    expect(id).toBe('piece-1.jpg');
    expect(saved).toHaveLength(1);
    expect(saved[0].name).toBe('couverture.jpg');
    expect(saved[0].type).toBe('image/jpeg');
  });

  it('un emoji ou une adresse restent tels quels', async () => {
    expect(await storedRowIcon('🦊')).toBe('🦊');
    expect(await storedRowIcon('https://exemple.org/logo.png')).toBe(
      'https://exemple.org/logo.png',
    );
    expect(saved).toHaveLength(0);
  });

  it('une icône personnelle devient une pièce jointe, une seule pour la même image', async () => {
    const png = 'data:image/png;base64,iVBORw0KGgo=';
    const first = await storedRowIcon(png);
    const again = await storedRowIcon(png);
    expect(first).toBe('piece-1.png');
    expect(again).toBe(first);
    expect(saved).toHaveLength(1);
    expect(saved[0].type).toBe('image/png');
    // Un SVG garde son extension : le moteur le sert avec son type.
    const svg = `data:image/svg+xml;base64,${btoa('<svg xmlns="http://www.w3.org/2000/svg"/>')}`;
    expect(await storedRowIcon(svg)).toBe('piece-2.svg');
    expect(first.startsWith('data:')).toBe(false);
    // Les octets enregistrés sont ceux de l'image, décodés sans passer par `fetch`.
    expect(await saved[1].text()).toBe('<svg xmlns="http://www.w3.org/2000/svg"/>');
    // Adresse encodée en pourcents (sans base64) : décodée de même.
    const plain = `data:image/svg+xml;charset=utf-8,${encodeURIComponent('<svg id="é"/>')}`;
    expect(await storedRowIcon(plain)).toBe('piece-3.svg');
    expect(await saved[2].text()).toBe('<svg id="é"/>');
  });
});
