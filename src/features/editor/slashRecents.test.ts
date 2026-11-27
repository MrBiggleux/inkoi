import { beforeEach, describe, expect, it } from 'vitest';
import { MAX_RECENTS, recentSlashIds, recordSlashUse, withRecents } from './slashRecents';

const items = ['text', 'heading1', 'table', 'callout'].map((key) => ({ key, group: 'Base' }));

describe('commandes « / » récentes', () => {
  beforeEach(() => localStorage.clear());

  it('retient les dernières commandes, sans doublon, la plus récente en tête', () => {
    recordSlashUse('table');
    recordSlashUse('callout');
    recordSlashUse('table');
    expect(recentSlashIds()).toEqual(['table', 'callout']);
    for (let i = 0; i < 10; i++) recordSlashUse(`c${i}`);
    expect(recentSlashIds()).toHaveLength(MAX_RECENTS);
  });

  it('ignore un stockage abîmé', () => {
    localStorage.setItem('notylus.slash.recents', '{pas du json');
    expect(recentSlashIds()).toEqual([]);
  });

  it('menu vide : un groupe « Récents » en tête, le reste inchangé', () => {
    const out = withRecents(items, '', ['callout', 'disparue'], 'Récents');
    expect(out.map((i) => `${i.group}:${i.key}`)).toEqual([
      'Récents:recent:callout',
      'Base:text',
      'Base:heading1',
      'Base:table',
      'Base:callout',
    ]);
  });

  it('avec une saisie : les récents d’abord, sans copie', () => {
    const out = withRecents(items, 'ta', ['callout', 'table'], 'Récents');
    expect(out.map((i) => i.key)).toEqual(['callout', 'table', 'text', 'heading1']);
    expect(withRecents(items, 'x', [], 'Récents')).toBe(items);
  });
});
