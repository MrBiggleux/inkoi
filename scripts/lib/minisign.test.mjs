import { describe, expect, it } from 'vitest';
import { identifiantDeCle, memeCle } from './minisign.mjs';

// Fichiers fabriqués : mêmes deux lignes que ceux de `tauri signer`, avec des octets sans valeur.
const fichier = (commentaire, algorithme, identifiant, taille) => {
  const octets = Buffer.concat([
    Buffer.from(algorithme),
    Buffer.from(identifiant, 'hex'),
    Buffer.alloc(taille, 7),
  ]);
  return Buffer.from(`untrusted comment: ${commentaire}\n${octets.toString('base64')}\n`).toString(
    'base64',
  );
};
const publique = (identifiant) => fichier('minisign public key: essai', 'Ed', identifiant, 32);
const signature = (identifiant) =>
  fichier('signature from tauri secret key', 'ED', identifiant, 64);

describe('fichiers de tauri signer', () => {
  it("lit l'identifiant de la clé, d'une clé publique comme d'une signature", () => {
    expect(identifiantDeCle(publique('0102030405060708'))).toBe('0807060504030201');
    expect(identifiantDeCle(signature('ab517eda1adcb335'))).toBe('35B3DC1ADA7E51AB');
  });

  it('reconnaît la signature de la bonne clé et refuse celle d’une autre', () => {
    expect(memeCle(publique('0102030405060708'), signature('0102030405060708'))).toBe(true);
    expect(memeCle(publique('0102030405060708'), signature('ffeeddccbbaa9988'))).toBe(false);
  });

  it('ne prend pas un fichier vide ou tronqué pour une clé', () => {
    expect(identifiantDeCle('')).toBeNull();
    expect(identifiantDeCle(Buffer.from('untrusted comment: seul').toString('base64'))).toBeNull();
    expect(identifiantDeCle(Buffer.from('commentaire\nRWQ=\n').toString('base64'))).toBeNull();
    expect(memeCle('', '')).toBe(false);
  });
});
