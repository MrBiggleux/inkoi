import { describe, expect, it } from 'vitest';
import {
  defautsApple,
  estEmetteur,
  estIdentifiantDeCleApi,
  identifiantDeCleApi,
  jugerCertificat,
} from './secretsApple.mjs';

const MAINTENANT = new Date('2026-12-31T12:00:00Z');
const dans = (jours) => new Date(MAINTENANT.getTime() + jours * 24 * 60 * 60 * 1000);

describe('secrets Apple de release.yml', () => {
  it("lit le Key ID dans le nom du fichier d'Apple, et seulement là", () => {
    expect(identifiantDeCleApi('/Users/x/.private_keys/AuthKey_AB12CD34EF.p8')).toBe('AB12CD34EF');
    expect(identifiantDeCleApi('C:\\cles\\AuthKey_AB12CD34EF.p8')).toBe('AB12CD34EF');
    expect(identifiantDeCleApi('cle.p8')).toBeNull();
    expect(identifiantDeCleApi('AuthKey_trop-court.p8')).toBeNull();
  });

  it('reconnaît un Key ID et un Issuer ID bien formés', () => {
    expect(estIdentifiantDeCleApi('AB12CD34EF')).toBe(true);
    expect(estIdentifiantDeCleApi('ab12cd34ef')).toBe(false);
    expect(estIdentifiantDeCleApi('AB12CD34EF ')).toBe(false);
    expect(estEmetteur('69a6de70-03db-47e3-e053-5b8c7c11a4d1')).toBe(true);
    expect(estEmetteur('69a6de70-03db-47e3-e053')).toBe(false);
    expect(estEmetteur('AB12CD34EF')).toBe(false);
  });

  it('accepte un certificat Developer ID valable pour la notarisation', () => {
    const certificat = { nom: 'Developer ID Application: Essai (ABCDE12345)', expire: dans(900) };
    expect(jugerCertificat(certificat, { notarisation: true, maintenant: MAINTENANT })).toEqual({
      erreurs: [],
      avertissements: [],
    });
  });

  it('refuse un certificat expiré et prévient quand la fin approche', () => {
    const expire = { nom: 'Developer ID Application: Essai (ABCDE12345)', expire: dans(-1) };
    const bientot = { ...expire, expire: dans(20) };
    const options = { notarisation: true, maintenant: MAINTENANT };
    expect(jugerCertificat(expire, options).erreurs).toEqual([
      expect.stringContaining('a expiré le 2026-12-30'),
    ]);
    expect(jugerCertificat(bientot, options).erreurs).toEqual([]);
    expect(jugerCertificat(bientot, options).avertissements).toEqual([
      expect.stringContaining('expire le 2027-01-20'),
    ]);
  });

  it('refuse de notariser avec un certificat auto-signé, mais le laisse signer', () => {
    const certificat = { nom: 'Inkoi Signature', expire: dans(3000) };
    expect(
      jugerCertificat(certificat, { notarisation: true, maintenant: MAINTENANT }).erreurs,
    ).toEqual([expect.stringContaining('Developer ID Application')]);
    const seul = jugerCertificat(certificat, { notarisation: false, maintenant: MAINTENANT });
    expect(seul.erreurs).toEqual([]);
    expect(seul.avertissements).toEqual([expect.stringContaining('hors Developer ID')]);
  });

  it('ne trouve rien à redire à un ensemble complet ou absent', () => {
    expect(defautsApple([])).toEqual([]);
    expect(defautsApple(['TAURI_SIGNING_PRIVATE_KEY'])).toEqual([]);
    expect(defautsApple(['APPLE_CERTIFICATE', 'APPLE_CERTIFICATE_PASSWORD'])).toEqual([]);
    expect(
      defautsApple([
        'APPLE_CERTIFICATE',
        'APPLE_CERTIFICATE_PASSWORD',
        'APPLE_API_ISSUER',
        'APPLE_API_KEY',
        'APPLE_API_KEY_P8',
      ]),
    ).toEqual([]);
  });

  it('signale ce que release.yml ferait d’un ensemble incomplet', () => {
    expect(defautsApple(['APPLE_CERTIFICATE'])).toEqual([
      expect.stringContaining('APPLE_CERTIFICATE_PASSWORD manque'),
    ]);
    expect(
      defautsApple(['APPLE_CERTIFICATE', 'APPLE_CERTIFICATE_PASSWORD', 'APPLE_API_KEY']),
    ).toEqual([
      expect.stringContaining('notarisation incomplète (APPLE_API_ISSUER, APPLE_API_KEY_P8)'),
    ]);
    expect(defautsApple(['APPLE_API_ISSUER', 'APPLE_API_KEY', 'APPLE_API_KEY_P8'])).toEqual([
      expect.stringContaining('notarisation incomplète (APPLE_CERTIFICATE)'),
    ]);
  });
});
