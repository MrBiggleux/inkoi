import { describe, expect, it } from 'vitest';
import type { PageCover } from '@/lib/types';
import type { DatabaseContent, Row } from './model';
import {
  deleteProperty,
  duplicateRow,
  moveRow,
  setCell,
  setRowCover,
  setRowIcon,
  setRowPreview,
  updateProperty,
} from './ops';
import {
  rowCover,
  rowCoverImage,
  rowIcon,
  rowIconImage,
  withRowCover,
  withRowIcon,
} from './rowLook';

const PHOTO = '3f2a6c1e-0b7d-4c55-9a51-2d2f0c9a6b11.jpg';
const DATA = 'data:image/png;base64,AAAA';

const row = (extra: Record<string, unknown> = {}): Row =>
  ({
    id: 'r',
    cells: { t: 'Un' },
    createdAt: '2026-11-20T08:00:00.000Z',
    updatedAt: '2026-11-20T08:00:00.000Z',
    ...extra,
  }) as Row;

describe('couverture d’une ligne : une seule lecture pour toutes ses formes', () => {
  it('une chaîne, la forme d’avant, est une image', () => {
    expect(rowCover(row({ cover: PHOTO }))).toEqual({ type: 'image', value: PHOTO });
    expect(rowCover(row({ cover: 'https://exemple.org/a.jpg' }))).toEqual({
      type: 'image',
      value: 'https://exemple.org/a.jpg',
    });
    expect(rowCover(row({ cover: DATA }))).toEqual({ type: 'image', value: DATA });
    expect(rowCoverImage(row({ cover: PHOTO }))).toBe(PHOTO);
  });

  it('la chaîne et son allure : position et hauteur', () => {
    expect(rowCover(row({ cover: PHOTO, coverLook: { y: 30, height: 'large' } }))).toEqual({
      type: 'image',
      value: PHOTO,
      y: 30,
      height: 'large',
    });
  });

  it('sans image : un dégradé ou une couleur', () => {
    expect(
      rowCover(row({ coverLook: { type: 'gradient', value: 'aurore', height: 'small' } })),
    ).toEqual({ type: 'gradient', value: 'aurore', height: 'small' });
    expect(rowCover(row({ coverLook: { type: 'color', value: '#3f5170' } }))).toEqual({
      type: 'color',
      value: '#3f5170',
    });
    expect(rowCoverImage(row({ coverLook: { type: 'color', value: '#3f5170' } }))).toBeNull();
  });

  it('l’image l’emporte sur un dégradé resté à côté d’elle', () => {
    // Un ancien appareil pose une image (recette du web) sur une ligne qui avait un dégradé.
    expect(
      rowCover(row({ cover: PHOTO, coverLook: { type: 'gradient', value: 'aurore', y: 10 } })),
    ).toEqual({ type: 'image', value: PHOTO, y: 10 });
  });

  it('une couverture de page rangée dans `cover` se lit aussi', () => {
    const page = { type: 'image', value: PHOTO, y: 40, height: 'small', title: true };
    expect(rowCover(row({ cover: page }))).toEqual({
      type: 'image',
      value: PHOTO,
      y: 40,
      height: 'small',
    });
    expect(rowCover(row({ cover: { type: 'gradient', value: 'lagon' } }))).toEqual({
      type: 'gradient',
      value: 'lagon',
    });
  });

  it('rien, ou une valeur douteuse : pas de couverture', () => {
    for (const extra of [
      {},
      { cover: null },
      { cover: '' },
      { cover: 12 },
      { cover: { type: 'video', value: 'x' } },
      { cover: { type: 'image' } },
      { coverLook: { y: 20, height: 'large' } },
      { coverLook: { type: 'gradient' } },
      { coverLook: 'aurore' },
      { coverLook: ['gradient', 'aurore'] },
    ])
      expect(rowCover(row(extra)), JSON.stringify(extra)).toBeNull();
    // Position hors bornes ramenée, hauteur inconnue écartée.
    expect(rowCover(row({ cover: PHOTO, coverLook: { y: 480, height: 'géante' } }))).toEqual({
      type: 'image',
      value: PHOTO,
      y: 100,
    });
    expect(rowCover(row({ cover: PHOTO, coverLook: { y: Number.NaN } }))).toEqual({
      type: 'image',
      value: PHOTO,
    });
  });
});

describe('couverture d’une ligne : écriture', () => {
  it('l’image reste une chaîne dans `cover`, le reste va à côté', () => {
    const image: PageCover = { type: 'image', value: PHOTO, y: 30, height: 'large' };
    const written = withRowCover(row(), image);
    expect(written.cover).toBe(PHOTO);
    expect(written.coverLook).toEqual({ y: 30, height: 'large' });
    expect(rowCover(written)).toEqual(image);
    // Une image sans réglage n'ajoute que sa chaîne : la forme d'avant, à l'identique.
    expect(withRowCover(row(), { type: 'image', value: PHOTO })).toEqual(row({ cover: PHOTO }));
  });

  it('un dégradé ou une couleur ne laisse aucune chaîne dans `cover`', () => {
    const written = withRowCover(row({ cover: PHOTO, coverLook: { y: 30 } }), {
      type: 'gradient',
      value: 'aurore',
      height: 'small',
    });
    expect('cover' in written).toBe(false);
    expect(written.coverLook).toEqual({ type: 'gradient', value: 'aurore', height: 'small' });
  });

  it('l’option « titre sur la couverture » d’une page n’est pas gardée', () => {
    const written = withRowCover(row(), { type: 'color', value: '#3f5170', title: true });
    expect(written.coverLook).toEqual({ type: 'color', value: '#3f5170' });
  });

  it('retirer la couverture rend la ligne à sa forme d’origine', () => {
    const covered = withRowCover(row(), { type: 'image', value: PHOTO, y: 12 });
    expect(withRowCover(covered, null)).toEqual(row());
    expect(Object.keys(withRowCover(covered, null))).toEqual(Object.keys(row()));
  });

  it('une image `data:` n’est jamais écrite, sauf celle que la ligne porte déjà', () => {
    const before = row();
    expect(withRowCover(before, { type: 'image', value: DATA })).toBe(before);
    // Recette d'exemple, ancien import : changer la hauteur garde l'image.
    const legacy = row({ cover: DATA });
    expect(withRowCover(legacy, { type: 'image', value: DATA, height: 'small' })).toEqual(
      row({ cover: DATA, coverLook: { height: 'small' } }),
    );
  });
});

describe('icône d’une ligne', () => {
  it('un emoji, une pièce jointe ou une adresse', () => {
    expect(rowIcon(row({ icon: '🦊' }))).toBe('🦊');
    expect(rowIcon(row())).toBeNull();
    expect(rowIcon(row({ icon: { emoji: '🦊' } }))).toBeNull();
    expect(rowIconImage('🦊')).toBeNull();
    expect(rowIconImage('1️⃣')).toBeNull();
    expect(rowIconImage(PHOTO)).toBe(PHOTO);
    // Identifiant sans extension (moteur de démonstration).
    expect(rowIconImage('3f2a6c1e-0b7d-4c55-9a51-2d2f0c9a6b11')).toBe(
      '3f2a6c1e-0b7d-4c55-9a51-2d2f0c9a6b11',
    );
    expect(rowIconImage('https://exemple.org/logo.png')).toBe('https://exemple.org/logo.png');
    expect(rowIconImage('../notylus.db')).toBeNull();
    expect(rowIconImage(null)).toBeNull();
  });

  it('s’écrit et se retire sans laisser de clé', () => {
    expect(withRowIcon(row(), '🦊')).toEqual(row({ icon: '🦊' }));
    expect(withRowIcon(row({ icon: '🦊' }), null)).toEqual(row());
    expect('icon' in withRowIcon(row({ icon: '🦊' }), null)).toBe(false);
  });

  it('une image `data:` n’est jamais écrite dans la ligne', () => {
    const before = row({ icon: '🦊' });
    expect(withRowIcon(before, DATA)).toBe(before);
  });
});

describe('opérations sur une base', () => {
  const db = (rows: Row[]): DatabaseContent => ({
    properties: [
      { id: 't', name: 'Nom', type: 'title' },
      { id: 'n', name: 'Rang', type: 'number' },
    ],
    rows,
    views: [{ id: 'v', name: 'Tableau', type: 'table' }],
    activeViewId: 'v',
  });
  const look = { icon: '🦊', cover: PHOTO, coverLook: { y: 30, height: 'large' } };
  const lookOf = ({ icon, cover, coverLook }: Row) => ({ icon, cover, coverLook });

  it('icône et couverture d’une ligne, date de modification mise à jour', () => {
    const base = db([row(), { ...row(), id: 'autre' }]);
    const withIcon = setRowIcon(base, 'r', '🦊');
    expect(withIcon.rows[0].icon).toBe('🦊');
    expect(withIcon.rows[0].updatedAt).not.toBe(base.rows[0].updatedAt);
    // L'autre ligne n'est pas recopiée : sa carte, en `memo`, n'est pas redessinée.
    expect(withIcon.rows[1]).toBe(base.rows[1]);
    const covered = setRowCover(withIcon, 'r', { type: 'gradient', value: 'aurore' });
    expect(rowCover(covered.rows[0])).toEqual({ type: 'gradient', value: 'aurore' });
    expect(covered.rows[0].icon).toBe('🦊');
    // Rien à changer (ligne inconnue, image `data:` refusée) : la base elle-même est rendue.
    expect(setRowIcon(base, 'inconnue', '🦊')).toBe(base);
    expect(setRowCover(base, 'r', { type: 'image', value: DATA })).toBe(base);
  });

  it('une ligne sans icône ni couverture garde exactement ses clés', () => {
    const base = db([row()]);
    const edited = setCell(base, 'r', 't', 'Un bis');
    expect(Object.keys(edited.rows[0]).sort()).toEqual(['cells', 'createdAt', 'id', 'updatedAt']);
    const copy = duplicateRow(base, 'r').rows[1];
    expect(Object.keys(copy).sort()).toEqual(['cells', 'createdAt', 'id', 'updatedAt']);
    const cleared = setRowCover(setRowIcon(setRowIcon(base, 'r', '🦊'), 'r', null), 'r', null);
    expect(Object.keys(cleared.rows[0]).sort()).toEqual(['cells', 'createdAt', 'id', 'updatedAt']);
  });

  it('la copie d’une ligne garde son icône et sa couverture', () => {
    const base = db([row(look)]);
    const [source, copy] = duplicateRow(base, 'r').rows;
    expect(lookOf(copy)).toEqual(look);
    expect(copy.id).not.toBe(source.id);
    // Copie indépendante : régler la couverture de l'une ne touche pas l'autre.
    expect(copy.coverLook).not.toBe(source.coverLook);
  });

  /*
   * Contrat tenu avec un appareil d'une autre version (ADR 0021, « à vérifier au lot R1.1 ») :
   * réécrire une ligne garde les champs que cette version ne connaît pas. Vérifié sur le code
   * d'avant le lot pour `icon`, `cover` et `coverLook` ; les lots suivants en ajouteront d'autres.
   */
  it('les champs inconnus d’une ligne survivent à chaque réécriture', () => {
    const future = { ...look, futur: { lot: 'R1.2' } };
    const base = db([row(future), { ...row(), id: 'autre' }]);
    const kept = (next: DatabaseContent) =>
      (next.rows.find((r) => r.id === 'r') as unknown as { futur?: unknown }).futur;
    for (const next of [
      setCell(base, 'r', 't', 'Un bis'),
      moveRow(base, 'r', null),
      moveRow(base, 'r', null, { propertyId: 'n', value: 9 }),
      setRowPreview(base, 'r', { text: 'aperçu' }),
      updateProperty(base, 'n', { type: 'text' }),
      deleteProperty(base, 'n'),
      setRowIcon(base, 'r', '🐟'),
      setRowCover(base, 'r', null),
    ])
      expect(kept(next)).toEqual({ lot: 'R1.2' });
    expect(lookOf(setCell(base, 'r', 't', 'Un bis').rows[0])).toEqual(look);
    expect(lookOf(moveRow(base, 'r', null).rows[1])).toEqual(look);
  });
});
