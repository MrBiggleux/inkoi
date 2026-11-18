import { describe, expect, it } from 'vitest';
import { asPersonal, cleanName, isPersonalId, readPersonalThemes, uniqueName } from './personal';
import { DEFAULT_THEME, PRESETS } from './tokens';

describe('thèmes personnels (#92)', () => {
  it('trouve un nom libre et nettoie les noms', () => {
    expect(uniqueName('Atelier', [])).toBe('Atelier');
    expect(uniqueName('Atelier', ['atelier', 'Atelier (2)'])).toBe('Atelier (3)');
    expect(cleanName('   ', 'Mon thème')).toBe('Mon thème');
    expect(cleanName('  Bleu   nuit ', 'x')).toBe('Bleu nuit');
    expect(cleanName('x'.repeat(100), 'y')).toHaveLength(60);
  });

  it('copie un thème sous un nouvel identifiant personnel', () => {
    const copy = asPersonal(PRESETS[1], 'Encre', ['Encre']);
    expect(isPersonalId(copy.id)).toBe(true);
    expect(copy.name).toBe('Encre (2)');
    expect(copy.palette).toBe(PRESETS[1].palette);
    copy.typography.baseSize = 30;
    expect(PRESETS[1].typography.baseSize).not.toBe(30);
  });

  it('relit le réglage : thèmes relus, identifiants sûrs, doublons retirés', () => {
    expect(readPersonalThemes(null)).toEqual([]);
    const a = asPersonal(DEFAULT_THEME, 'A', []);
    const read = readPersonalThemes([
      a,
      a,
      { ...a, id: 'papeterie-clair', name: '' },
      'pas un thème',
    ]);
    expect(read).toHaveLength(2);
    expect(read[0]).toEqual(a);
    expect(isPersonalId(read[1].id)).toBe(true);
    expect(read[1].id).not.toBe(a.id);
    // Sans nom : celui du préréglage de sa palette.
    expect(read[1].name).toBe(PRESETS.find((p) => p.palette === a.palette)!.name);
  });
});
