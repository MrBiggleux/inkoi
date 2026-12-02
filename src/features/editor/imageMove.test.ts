import { describe, expect, it } from 'vitest';
import { twinsOf } from './imageMove';

// Relecture de 597b8dd : `twinsOf` compte comme `covering` du cœur (row_image.rs).
const PHOTO = '3f2a6c1e-0b7d-4c55-9a51-2d2f0c9a6b11.jpg';
const image = (attrs: Record<string, unknown>) => ({ type: 'image', attrs });
const doc = (...content: unknown[]) => ({ type: 'doc', content });

describe('twinsOf', () => {
  const node = image({ attachment: PHOTO, caption: 'Quais', alt: null, title: '' });

  it('compte les blocs de la même image qui portent tout ce que porte le bloc', () => {
    const twin = image({ attachment: PHOTO, caption: 'Quais', width: 60 });
    const nested = { type: 'blockquote', content: [twin] };
    expect(twinsOf(doc(twin, nested), node)).toBe(2);
  });

  it('ni une autre image, ni la même image sans sa légende ou avec une autre', () => {
    const content = doc(
      image({ attachment: PHOTO }),
      image({ attachment: PHOTO, caption: 'Autre' }),
      image({ attachment: 'autre.jpg', caption: 'Quais' }),
      { type: 'paragraph' },
    );
    expect(twinsOf(content, node)).toBe(0);
  });

  it('rien à compter sans image, ni dans un contenu illisible', () => {
    expect(twinsOf(doc(), image({ caption: 'Quais' }))).toBe(0);
    expect(twinsOf(null, node)).toBe(0);
  });
});
