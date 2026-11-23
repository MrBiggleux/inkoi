import { beforeEach, describe, expect, it } from 'vitest';
import { journalSpace, spaceName, useSpaces } from './spaces';
import type { Space } from '@/lib/types';

const space = (id: string, name = ''): Space => ({
  id,
  name,
  icon: null,
  color: null,
  position: 1,
  pages: 0,
  createdAt: '',
  updatedAt: '',
});

describe('espaces (E1.4)', () => {
  beforeEach(() =>
    useSpaces.setState({
      spaces: [space('personal'), space('work', 'Travail')],
      current: 'personal',
      loaded: true,
      journalSpace: null,
    }),
  );

  it('nomme « Mon espace » l’espace d’origine resté sans nom', () => {
    expect(spaceName(space('personal'))).toBe('Mon espace');
    expect(spaceName(space('work', 'Travail'))).toBe('Travail');
    expect(spaceName(space('autre'))).toBe('Espace sans nom');
  });

  it('range le journal dans l’espace choisi, ou dans « Personnel » s’il a disparu', () => {
    expect(journalSpace()).toBe('personal');
    useSpaces.setState({ journalSpace: 'work' });
    expect(journalSpace()).toBe('work');
    useSpaces.setState({ journalSpace: 'disparu' });
    expect(journalSpace()).toBe('personal');
    useSpaces.setState({ loaded: false });
    expect(journalSpace()).toBeNull();
  });

  it('ne choisit qu’un espace connu', () => {
    useSpaces.getState().select('inconnu');
    expect(useSpaces.getState().current).toBe('personal');
    useSpaces.getState().select('work');
    expect(useSpaces.getState().current).toBe('work');
  });
});
