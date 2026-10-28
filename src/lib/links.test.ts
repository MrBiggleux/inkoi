import { describe, expect, it } from 'vitest';
import { basicPreview, domainOf, oembedEndpoint, toUrl } from './links';

describe('toUrl', () => {
  it('reconnaît les adresses complètes ou abrégées', () => {
    expect(toUrl('https://exemple.fr/a?b=1')).toBe('https://exemple.fr/a?b=1');
    expect(toUrl('  www.notion.so ')).toBe('https://www.notion.so/');
    expect(toUrl('lemonde.fr/economie')).toBe('https://lemonde.fr/economie');
  });

  it("refuse le texte qui n'est pas un lien seul", () => {
    expect(toUrl('voir https://exemple.fr')).toBeNull();
    expect(toUrl('bonjour')).toBeNull();
    expect(toUrl('fichier.txt')).toBeNull();
    expect(toUrl('javascript:alert(1)')).toBeNull();
    expect(toUrl('')).toBeNull();
  });
});

describe('aperçus', () => {
  it('donne le domaine sans www et une icône', () => {
    expect(domainOf('https://www.youtube.com/watch?v=x')).toBe('youtube.com');
    expect(basicPreview('https://www.exemple.fr/page').favicon).toBe(
      'https://www.exemple.fr/favicon.ico',
    );
  });

  it('utilise oEmbed pour les vidéos', () => {
    expect(oembedEndpoint('https://youtu.be/abc')).toBe(
      'https://www.youtube.com/oembed?format=json&url=https%3A%2F%2Fyoutu.be%2Fabc',
    );
    expect(oembedEndpoint('https://vimeo.com/123')).toContain('vimeo.com/api/oembed.json');
    expect(oembedEndpoint('https://www.lemonde.fr')).toBeNull();
  });
});
