import { describe, expect, it } from 'vitest';
import {
  addItems,
  allTags,
  attachmentsOf,
  emptyPortfolio,
  itemFromAttachment,
  itemFromUrl,
  moveItem,
  noteItem,
  readPortfolio,
  removeItems,
  updateItem,
  visibleItems,
} from './ops';

const now = new Date('2026-11-15T10:00:00Z');

describe('portfolio', () => {
  it('relecture : vide, plus récent, abîmé, champs inconnus gardés', () => {
    expect(readPortfolio(null)).toEqual({ ok: true, portfolio: emptyPortfolio() });
    expect(readPortfolio({ schema: 9, items: [] })).toEqual({ ok: false, reason: 'newer' });
    expect(readPortfolio({ schema: 1, items: [{ kind: 'image' }] })).toEqual({
      ok: false,
      reason: 'invalid',
    });
    expect(readPortfolio('texte')).toEqual({ ok: false, reason: 'invalid' });
    const read = readPortfolio({
      schema: 1,
      layout: 'inconnue',
      items: [{ id: 'a', kind: 'hologramme', tags: [' A ', 'a'], extra: 1 }],
    });
    expect(read.ok).toBe(true);
    if (!read.ok) return;
    expect(read.portfolio.layout).toBe('masonry');
    expect(read.portfolio.items[0]).toMatchObject({
      kind: 'hologramme',
      title: '',
      tags: ['A'],
      extra: 1,
    });
  });

  it('adresses : vidéo, image, lien ; refus des adresses non web', () => {
    expect(itemFromUrl('https://youtu.be/dQw4w9WgXcQ', now)).toMatchObject({
      kind: 'video',
      title: '',
    });
    expect(itemFromUrl('https://exemple.org/photos/plage.jpg', now)).toMatchObject({
      kind: 'image',
      title: 'plage',
    });
    expect(itemFromUrl('https://exemple.org/article', now)).toMatchObject({ kind: 'link' });
    expect(itemFromUrl('javascript:alert(1)')).toBeNull();
    expect(itemFromUrl('pas une adresse')).toBeNull();
  });

  it('ajout, modification, déplacement, suppression', () => {
    const image = itemFromAttachment(
      { id: 'x.png', name: 'Affiche.png', mime: 'image/png', size: 10 },
      { thumbnail: 'y.jpg', ratio: 1.5 },
      now,
    );
    const pdf = itemFromAttachment(
      { id: 'z.pdf', name: 'Devis.pdf', mime: 'application/pdf', size: 10 },
      {},
      now,
    );
    const note = noteItem('Idée', now);
    let p = addItems(emptyPortfolio(), [image, pdf]);
    p = addItems(p, [note]);
    expect(p.items.map((i) => i.kind)).toEqual(['note', 'image', 'file']);
    expect(image.title).toBe('Affiche');
    p = updateItem(p, image.id, {
      tags: ['Affiche', 'affiche', ' 2026 '],
      caption: 'Version finale',
    });
    expect(p.items[1]).toMatchObject({ tags: ['Affiche', '2026'], caption: 'Version finale' });
    p = { ...moveItem({ ...p, sort: 'recent' }, note.id, 5) };
    expect(p.sort).toBe('manual');
    expect(p.items.map((i) => i.kind)).toEqual(['image', 'file', 'note']);
    expect(attachmentsOf(p)).toEqual(['x.png', 'y.jpg', 'z.pdf']);
    expect(removeItems(p, [pdf.id]).items).toHaveLength(2);
  });

  it('filtres, recherche sans accents, tris, étiquettes', () => {
    const a = { ...noteItem('Recette de crêpes', new Date('2026-01-01')), tags: ['Cuisine'] };
    const b = {
      ...itemFromUrl('https://exemple.org/zebre', new Date('2026-03-01'))!,
      title: 'Zèbre',
      tags: ['animaux'],
    };
    const c = {
      ...itemFromUrl('https://youtu.be/dQw4w9WgXcQ', new Date('2026-02-01'))!,
      title: 'Âne',
      tags: ['Animaux'],
    };
    const p = { ...emptyPortfolio(), items: [a, b, c] };
    expect(visibleItems(p, { kind: 'video' }).map((i) => i.id)).toEqual([c.id]);
    expect(visibleItems(p, { tag: 'ANIMAUX' }).map((i) => i.id)).toEqual([b.id, c.id]);
    expect(visibleItems(p, { query: 'crepes' }).map((i) => i.id)).toEqual([a.id]);
    // Règle commune du repli (#520) : une ligature, un tiret pour une espace.
    const d = { ...noteItem('Cœur d’artichaut', new Date('2026-04-01')), tags: [] };
    const more = { ...p, items: [...p.items, d] };
    expect(visibleItems(more, { query: 'coeur d artichaut' }).map((i) => i.id)).toEqual([d.id]);
    expect(visibleItems(more, { query: 'recette-de' }).map((i) => i.id)).toEqual([a.id]);
    expect(visibleItems({ ...p, sort: 'recent' }, {}).map((i) => i.id)).toEqual([b.id, c.id, a.id]);
    expect(visibleItems({ ...p, sort: 'title' }, {}, 'fr').map((i) => i.title)).toEqual([
      '',
      'Âne',
      'Zèbre',
    ]);
    expect(visibleItems({ ...p, sort: 'kind' }, {}).map((i) => i.kind)).toEqual([
      'video',
      'link',
      'note',
    ]);
    expect(allTags(p.items, 'fr')).toEqual(['animaux', 'Cuisine']);
  });
});
