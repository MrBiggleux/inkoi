import { describe, expect, it } from 'vitest';
import { formatClock, parseDuration, parseSteps, readSteps } from './steps';

describe('étapes', () => {
  it('trouve la durée écrite dans une étape', () => {
    expect(parseDuration('Cuire 12 min à 180 °C.')).toBe(720);
    expect(parseDuration('Laisser reposer 1 h 30.')).toBe(5400);
    expect(parseDuration('Laisser lever 2 heures')).toBe(7200);
    expect(parseDuration('Bake for 25 minutes')).toBe(1500);
    expect(parseDuration('Mélanger 30 s')).toBe(30);
    expect(parseDuration('Kuvati 10 minuta')).toBe(600);
    expect(parseDuration('Ajouter 2 sachets et 5 hommes')).toBeNull();
    expect(parseDuration('Mélanger la farine')).toBeNull();
    expect(parseDuration('Cuire 1,5 min')).toBe(90);
  });

  it('garde les identifiants des étapes inchangées, retire la numérotation saisie', () => {
    const first = parseSteps('Préchauffer le four\nCuire 12 min');
    const again = parseSteps('1. Préchauffer le four\n2) Cuire 15 min', first);
    expect(again[0]).toEqual(first[0]);
    expect(again[1].id).not.toBe(first[1].id);
    expect(again[1].text).toBe('Cuire 15 min');
    expect(readSteps({ items: [{ text: 'a' }, 3] })).toHaveLength(1);
  });

  it('affiche le temps restant', () => {
    expect(formatClock(245)).toBe('4:05');
    expect(formatClock(3729)).toBe('1:02:09');
    expect(formatClock(-3)).toBe('0:00');
  });
});
