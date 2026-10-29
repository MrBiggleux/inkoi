import { afterEach, describe, expect, it } from 'vitest';
import { readModalSize, resizedTo } from './useModalSize';

const ecran = { width: 1440, height: 900 };

describe('resizedTo', () => {
  it('grandit du double du déplacement (fenêtre centrée)', () => {
    expect(resizedTo({ width: 860, height: 700 }, { x: 20, y: 10 }, ecran)).toEqual({
      width: 900,
      height: 720,
    });
  });

  it('ne descend pas sous la taille minimale', () => {
    expect(resizedTo({ width: 600, height: 500 }, { x: -200, y: -200 }, ecran)).toEqual({
      width: 560,
      height: 420,
    });
  });

  it("ne dépasse pas l'écran, marge comprise", () => {
    expect(resizedTo({ width: 1300, height: 800 }, { x: 500, y: 500 }, ecran)).toEqual({
      width: 1408,
      height: 868,
    });
  });

  it("sur un petit écran, l'écran l'emporte sur la taille minimale", () => {
    expect(
      resizedTo({ width: 400, height: 400 }, { x: 0, y: 0 }, { width: 420, height: 380 }),
    ).toEqual({ width: 388, height: 348 });
  });
});

describe('readModalSize', () => {
  afterEach(() => localStorage.clear());

  it('sans clé ni valeur : taille par défaut', () => {
    expect(readModalSize(undefined)).toEqual({ size: null, maximized: false });
    expect(readModalSize('settings')).toEqual({ size: null, maximized: false });
  });

  it('relit la taille et l’agrandissement enregistrés', () => {
    localStorage.setItem(
      'bestiaire.modal.settings',
      JSON.stringify({ size: { width: 900, height: 640 }, maximized: true }),
    );
    expect(readModalSize('settings')).toEqual({
      size: { width: 900, height: 640 },
      maximized: true,
    });
  });

  it('ignore une valeur illisible', () => {
    localStorage.setItem('bestiaire.modal.settings', '{pas du json');
    expect(readModalSize('settings')).toEqual({ size: null, maximized: false });
    localStorage.setItem('bestiaire.modal.settings', JSON.stringify({ size: { width: 'x' } }));
    expect(readModalSize('settings')).toEqual({ size: null, maximized: false });
  });
});
