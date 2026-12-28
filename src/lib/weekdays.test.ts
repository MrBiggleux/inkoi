import { describe, expect, it } from 'vitest';
import { LANGUAGES } from '@/i18n';
import { firstWeekday, weekdayNames, workdayNames } from './weekdays';

describe('jours de la semaine d’une langue', () => {
  it('les trois langues de l’interface commencent leur semaine le lundi', () => {
    for (const { locale } of LANGUAGES) expect(firstWeekday(locale), locale).toBe(1);
    expect(weekdayNames('fr-FR')).toEqual([
      'Lundi',
      'Mardi',
      'Mercredi',
      'Jeudi',
      'Vendredi',
      'Samedi',
      'Dimanche',
    ]);
    expect(weekdayNames('en-GB')[0]).toBe('Monday');
    expect(weekdayNames('sr-Latn-RS')).toEqual([
      'Ponedeljak',
      'Utorak',
      'Sreda',
      'Četvrtak',
      'Petak',
      'Subota',
      'Nedelja',
    ]);
  });

  it('l’ordre vient de la langue, pas d’un lundi écrit en dur', () => {
    // Aux États-Unis, la semaine commence le dimanche.
    expect(firstWeekday('en-US')).toBe(7);
    expect(weekdayNames('en-US')).toEqual([
      'Sunday',
      'Monday',
      'Tuesday',
      'Wednesday',
      'Thursday',
      'Friday',
      'Saturday',
    ]);
  });

  it('toujours sept jours différents, abrégés ou non, avec une majuscule et sans point', () => {
    for (const locale of ['fr-FR', 'en-GB', 'sr-Latn-RS', 'en-US'])
      for (const width of ['long', 'short'] as const) {
        const names = weekdayNames(locale, width);
        expect(new Set(names).size).toBe(7);
        for (const name of names) {
          expect(name).toBe(name.charAt(0).toLocaleUpperCase(locale) + name.slice(1));
          expect(name.endsWith('.')).toBe(false);
        }
      }
  });

  it('jours ouvrés : du lundi au vendredi, même si la semaine commence le dimanche', () => {
    expect(workdayNames('en-US')).toEqual(['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday']);
    for (const { locale } of LANGUAGES)
      expect(workdayNames(locale), locale).toEqual(weekdayNames(locale).slice(0, 5));
  });

  it('langue inconnue du moteur : lundi, sans erreur', () => {
    expect(firstWeekday('pas une langue')).toBe(1);
  });
});
