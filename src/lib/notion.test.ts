import { describe, expect, it } from 'vitest';
import { notionTree, topSelected, type NotionItem } from './notion';

const item = (id: string, title: string, parentId: string | null, extra = {}): NotionItem => ({
  id,
  object: 'page',
  pageId: id,
  databaseId: null,
  title,
  icon: null,
  parentId,
  url: null,
  lastEdited: null,
  ...extra,
});

describe('arbre des pages Notion partagées', () => {
  it('chaque page sous son parent partagé, sinon à la racine, triée par titre', () => {
    const tree = notionTree([
      item('b', 'Zèbre', null),
      item('a', 'Accueil', null),
      item('c', 'Enfant', 'a'),
      item('s', 'Tâches', 'a', { object: 'data_source', databaseId: 'db' }),
      // Ligne rangée sous la base (ancien parent) : rejoint sa source.
      item('r', 'Ligne', 'db'),
      item('o', 'Orpheline', 'non-partagee'),
    ]);
    expect(tree.map((n) => n.item.title)).toEqual(['Accueil', 'Orpheline', 'Zèbre']);
    expect(tree[0].children.map((n) => n.item.title)).toEqual(['Enfant', 'Tâches']);
    expect(tree[0].children[1].children.map((n) => n.item.id)).toEqual(['r']);
  });

  it('seuls les éléments cochés les plus hauts partent au moteur (le reste suit)', () => {
    const tree = notionTree([
      item('a', 'Accueil', null),
      item('c', 'Enfant', 'a'),
      item('s', 'Tâches', 'a', { object: 'data_source', databaseId: 'db' }),
      item('r', 'Ligne', 's'),
      item('z', 'Zèbre', null),
      item('y', 'Sous-page', 'z'),
    ]);
    const ids = (selected: string[]) => topSelected(tree, new Set(selected)).map((i) => i.id);
    // « Tout sélectionner » : deux racines seulement.
    expect(ids(['a', 'c', 's', 'r', 'z', 'y'])).toEqual(['a', 'z']);
    // Une base cochée sans sa page : la base, pas ses lignes.
    expect(ids(['s', 'r', 'y'])).toEqual(['s', 'y']);
  });
});
