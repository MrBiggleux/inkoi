// Image déplacée entre le contenu d'une ligne et sa couverture : le geste voulu, en fonctions
// pures (`rowImageMove.ts`). Le déplacement lui-même est fait par le cœur (`row_image.rs`, et sa
// copie du moteur de démonstration : `demoRowImage.test.ts`) ; le geste complet :
// `rowImageMove.test.tsx`.
import { getSchema, type JSONContent } from '@tiptap/core';
import { describe, expect, it } from 'vitest';
import { documentExtensions } from '@/features/editor/extensions';
import type { Row } from './model';
import {
  coverValueOfImage,
  imageInContent,
  imageOfCover,
  keptImageAttrs,
  lookForImage,
  moveToContent,
  moveToCover,
  pathAt,
  replayOf,
} from './rowImageMove';
import { withRowCover } from './rowLook';

const PHOTO = '3f2a6c1e-0b7d-4c55-9a51-2d2f0c9a6b11.jpg';
const OLD = '9b1c2d3e-4f50-4a61-8b72-c3d4e5f60718.png';
const WEB = 'https://exemple.org/photo.jpg';
const DATA = 'data:image/png;base64,iVBORw0KGgo=';

const row = (extra: Partial<Row> = {}): Row => ({
  id: 'r',
  cells: { t: 'Un' },
  createdAt: '2026-11-20T08:00:00.000Z',
  updatedAt: '2026-11-20T08:00:00.000Z',
  ...extra,
});
const full = {
  attachment: PHOTO,
  alt: 'Quais',
  caption: 'Au lever du jour',
  width: 60,
  ratio: 0.5,
};
const kept = { alt: 'Quais', caption: 'Au lever du jour', width: 60, ratio: 0.5 };

describe('ce qui peut devenir une couverture', () => {
  it('une pièce jointe, ou une adresse https:', () => {
    expect(coverValueOfImage({ attachment: PHOTO })).toBe(PHOTO);
    expect(coverValueOfImage({ src: WEB })).toBe(WEB);
    expect(coverValueOfImage({ attachment: PHOTO, src: WEB })).toBe(PHOTO);
  });

  it('une image intégrée (data:) aussi : le cœur la sort d’abord en pièce jointe', () => {
    expect(coverValueOfImage({ src: DATA })).toBe(DATA);
    // Le geste la désigne par ce que le document porte ; le cœur écrit l'identifiant du fichier.
    expect(moveToCover(row(), { src: DATA, alt: 'Phare' }, [2])).toEqual({
      expect: [{ cover: null, coverLook: null }],
      take: { value: DATA, path: [2] },
      put: null,
      cover: DATA,
      coverLook: { image: { alt: 'Phare' } },
    });
  });

  it('ni une adresse http:, ni un bloc en attente, ni un identifiant douteux', () => {
    expect(coverValueOfImage({ src: 'http://exemple.org/a.jpg' })).toBeNull();
    expect(coverValueOfImage({ src: null, attachment: null })).toBeNull();
    expect(coverValueOfImage({ attachment: '../../etc/passwd' })).toBeNull();
    expect(moveToCover(row(), { src: 'http://exemple.org/a.jpg' }, [0])).toBeNull();
  });

  it('les attributs sans place sur une couverture sont triés', () => {
    expect(keptImageAttrs({ ...full, src: null })).toEqual(kept);
    expect(keptImageAttrs({ alt: '', caption: 3, width: 400, ratio: -1 })).toEqual({});
  });

  it('le repère du bloc (`blockId`) et sa décoration sont gardés : une citation retrouve l’image à son retour', () => {
    // Relecture de la PR 551 (D4) : une image est citable, et ne se retrouve que par ce repère.
    expect(keptImageAttrs({ ...full, blockId: 'abc', decoration: 'washi' })).toEqual({
      ...kept,
      blockId: 'abc',
      decoration: 'washi',
    });
    expect(keptImageAttrs({ blockId: '', decoration: 3 })).toEqual({});
    // Ils reviennent avec l'image.
    const cover = moveToCover(row(), { attachment: PHOTO, blockId: 'abc' }, [0])!;
    expect(cover.coverLook).toEqual({ image: { blockId: 'abc' } });
    expect(imageOfCover({ cover: PHOTO, coverLook: cover.coverLook as Row['coverLook'] })).toEqual({
      attachment: PHOTO,
      blockId: 'abc',
    });
  });
});

describe('vers la couverture', () => {
  it('sans couverture : l’image quitte le contenu, ce qu’elle avait est gardé', () => {
    expect(moveToCover(row(), full, [1])).toEqual({
      expect: [{ cover: null, coverLook: null }],
      take: { value: PHOTO, path: [1] },
      put: null,
      cover: PHOTO,
      coverLook: { image: kept },
    });
  });

  it('une image de couverture, même intégrée ou en http:, prend sa place', () => {
    for (const old of [OLD, DATA, 'http://exemple.org/a.jpg']) {
      const move = moveToCover(
        row({ cover: old, coverLook: { y: 20, height: 'small' } }),
        full,
        [1],
      );
      expect(move?.expect).toEqual([{ cover: old, coverLook: { y: 20, height: 'small' } }]);
      expect(move?.put).toEqual({
        node: { type: 'image', attrs: old === OLD ? { attachment: OLD } : { src: old } },
        path: [1],
      });
      // La hauteur reste, la position de l'ancienne image non.
      expect(move?.coverLook).toEqual({ height: 'small', image: kept });
    }
  });

  it('un dégradé est remplacé, sa hauteur reste', () => {
    const move = moveToCover(
      row({ coverLook: { type: 'gradient', value: 'aurore', height: 'large' } }),
      { attachment: PHOTO },
      [0],
    );
    expect(move).toMatchObject({
      expect: [{ cover: null, coverLook: { type: 'gradient', value: 'aurore', height: 'large' } }],
      put: null,
      coverLook: { height: 'large' },
    });
  });

  it('déjà la couverture : rien ne s’échange, son cadrage reste', () => {
    const move = moveToCover(
      row({ cover: PHOTO, coverLook: { y: 30, image: { caption: 'Ancienne' } } }),
      full,
      [0],
    );
    expect(move).toMatchObject({
      expect: [{ cover: PHOTO, coverLook: { y: 30, image: { caption: 'Ancienne' } } }],
      put: null,
      coverLook: { y: 30, image: kept },
    });
  });
});

describe('vers le contenu', () => {
  it('toute image de couverture, avec ce qui avait été gardé', () => {
    const there = row({ cover: PHOTO, coverLook: { y: 80, image: kept } });
    expect(imageOfCover(there)).toEqual(full);
    expect(moveToContent(there)).toEqual({
      expect: [{ cover: PHOTO, coverLook: { y: 80, image: kept } }],
      take: null,
      put: { node: { type: 'image', attrs: full }, path: [0] },
      cover: null,
    });
    for (const old of [WEB, DATA, 'http://exemple.org/a.jpg'])
      expect(moveToContent(row({ cover: old }))?.put).toEqual({
        node: { type: 'image', attrs: { src: old } },
        path: [0],
      });
  });

  it('rien pour un dégradé, une couleur ou sans couverture', () => {
    expect(moveToContent(row({ coverLook: { type: 'gradient', value: 'aurore' } }))).toBeNull();
    expect(moveToContent(row({ coverLook: { type: 'color', value: '#3f5170' } }))).toBeNull();
    expect(moveToContent(row())).toBeNull();
  });

  it('aller-retour : la même image, avec sa légende, sa largeur et son texte de remplacement', () => {
    const there = withRowCover(row(), { type: 'image', value: PHOTO });
    const moved = { ...there, coverLook: moveToCover(row(), full, [0])!.coverLook } as Row;
    // Le bandeau a été repositionné entre-temps : ce qui vient de l'image reste.
    const repositioned = withRowCover(moved, { type: 'image', value: PHOTO, y: 80 });
    expect(moveToContent(repositioned)?.put?.node).toEqual({ type: 'image', attrs: full });
  });
});

describe('reprise et repères', () => {
  it('rejoué : la couverture d’après est acceptée, l’image peut déjà manquer', () => {
    const move = moveToCover(row({ cover: OLD }), full, [1])!;
    expect(replayOf(move)).toMatchObject({
      expect: [
        { cover: OLD, coverLook: null },
        { cover: PHOTO, coverLook: { image: kept } },
      ],
      take: { value: PHOTO, path: [1], optional: true },
    });
    expect(replayOf(moveToContent(row({ cover: OLD }))!).expect).toEqual([
      { cover: OLD, coverLook: null },
      { cover: null, coverLook: null },
    ]);
  });

  it('rejoué : le bloc remis par une annulation garde son compte de doubles', () => {
    // Le cœur décide sur le contenu qu'il trouve : déjà remis, rien ; contenu d'avant, remis.
    const undo = {
      expect: [{ cover: PHOTO, coverLook: null }],
      take: null,
      put: { node: { type: 'image', attrs: { attachment: PHOTO } }, path: [1], twins: 1 },
      cover: null,
    };
    expect(replayOf(undo).put).toEqual(undo.put);
  });

  it('rejoué après une image intégrée : la couverture écrite est acceptée, pas seulement celle demandée', () => {
    // Le cœur écrit l'identifiant de la pièce jointe, pas la `data:` demandée : sans lui dans les
    // couvertures attendues, la reprise serait refusée (`rowImageChanged`).
    const move = moveToCover(row(), { src: DATA, caption: 'Phare' }, [1])!;
    const moved = {
      row: { id: 'r1', cover: PHOTO, coverLook: { image: { caption: 'Phare' } } },
      content: null,
      preview: null,
      put: null,
      twins: 0,
    };
    expect(replayOf(move, moved).expect).toEqual([
      { cover: null, coverLook: null },
      { cover: DATA, coverLook: { image: { caption: 'Phare' } } },
      { cover: PHOTO, coverLook: { image: { caption: 'Phare' } } },
    ]);
  });

  it('une image retrouvée à la place où le geste l’a mise, pas la première de la même référence', () => {
    const block = (caption: string) => ({ type: 'image', attrs: { attachment: PHOTO, caption } });
    const content = {
      type: 'doc',
      content: [block('À moi'), { type: 'paragraph' }, block('Échangée')],
    };
    expect(imageInContent(content, PHOTO)?.attrs.caption).toBe('À moi');
    expect(imageInContent(content, PHOTO, [2])).toMatchObject({
      attrs: { caption: 'Échangée' },
      path: [2],
    });
    // La place n'est plus la bonne (le texte a bougé) : la référence fait foi.
    expect(imageInContent(content, PHOTO, [1])?.path).toEqual([0]);
    expect(imageInContent(content, PHOTO, [7, 3])?.path).toEqual([0]);
  });

  it('la place d’un bloc, et une image retrouvée dans un contenu enregistré', () => {
    const schema = getSchema(documentExtensions('page', true));
    const content: JSONContent = {
      type: 'doc',
      content: [
        { type: 'paragraph', content: [{ type: 'text', text: 'Avant' }] },
        {
          type: 'columns',
          content: [
            { type: 'column', content: [{ type: 'image', attrs: full }] },
            { type: 'column', content: [{ type: 'paragraph' }] },
          ],
        },
      ],
    };
    const doc = schema.nodeFromJSON(content);
    let pos = -1;
    doc.descendants((node, at) => {
      if (node.type.name === 'image') pos = at;
    });
    expect(pathAt(doc, pos)).toEqual([1, 0, 0]);
    expect(imageInContent(content, PHOTO)).toEqual({ attrs: full, path: [1, 0, 0] });
    expect(imageInContent(content, OLD)).toBeNull();
  });

  it('allure d’une image qui devient la couverture', () => {
    expect(lookForImage(row(), { attachment: PHOTO })).toBeNull();
  });
});
