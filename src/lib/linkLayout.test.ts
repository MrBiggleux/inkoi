import { describe, expect, it } from 'vitest';
import {
  canRestore,
  hasOwnTexts,
  layoutsFor,
  lostSiteTexts,
  noteOf,
  wantsPreview,
  linkLayoutOf,
  shownTexts,
  siteTexts,
  withPreview,
} from './linkLayout';

const SITE = 'https://www.exemple.fr/article';
const VIDEO = 'https://www.youtube.com/watch?v=dQw4w9WgXcQ';
const preview = (title: string | null, description: string | null = null) => ({
  url: SITE,
  title,
  description,
  image: 'https://www.exemple.fr/image.jpg',
  siteName: 'Exemple',
  favicon: null,
  kind: 'article',
});

describe('disposition d’un aperçu de lien', () => {
  it('sans choix : l’allure d’avant (carte pour une vidéo, petite carte sinon)', () => {
    expect(linkLayoutOf({ url: SITE })).toBe('small');
    expect(linkLayoutOf({ url: SITE, layout: null, kind: 'website' })).toBe('small');
    expect(linkLayoutOf({ url: VIDEO, kind: 'video.other' })).toBe('card');
  });

  it('choix connu : gardé ; inconnu (version plus récente) ou impossible : celle par défaut', () => {
    for (const layout of ['row', 'small', 'card'] as const)
      expect(linkLayoutOf({ url: SITE, layout })).toBe(layout);
    expect(linkLayoutOf({ url: VIDEO, layout: 'player' })).toBe('player');
    expect(linkLayoutOf({ url: SITE, layout: 'player' })).toBe('small');
    expect(linkLayoutOf({ url: SITE, layout: 'mosaïque' })).toBe('small');
    expect(linkLayoutOf({ url: VIDEO, kind: 'video', layout: 7 })).toBe('card');
  });

  it('le lecteur n’est offert que pour un service que le bloc intégré sait lire', () => {
    expect(layoutsFor(VIDEO)).toEqual(['row', 'small', 'card', 'player']);
    expect(layoutsFor(SITE)).toEqual(['row', 'small', 'card']);
  });

  it('textes montrés : ceux du bloc, du site si le champ est vide ; pas de description en ligne', () => {
    const attrs = { url: SITE, title: null, siteTitle: 'Du site', description: 'À moi' };
    expect(shownTexts(attrs)).toEqual({ title: 'Du site', description: 'À moi' });
    expect(shownTexts({ ...attrs, layout: 'row' }).description).toBeNull();
    expect(shownTexts({ url: VIDEO, layout: 'player', description: 'x' }).description).toBeNull();
  });
});

describe('textes saisis et aperçu du site', () => {
  it('bloc neuf : le site noté à part, titre et description du bloc vides, le site montré', () => {
    const attrs = { url: SITE, title: null };
    const next = withPreview(preview('Titre du site', 'Résumé'));
    expect(next).toEqual({
      image: 'https://www.exemple.fr/image.jpg',
      siteName: 'Exemple',
      favicon: null,
      kind: 'article',
      siteTitle: 'Titre du site',
      siteDescription: 'Résumé',
    });
    expect(shownTexts({ ...attrs, ...next })).toEqual({
      title: 'Titre du site',
      description: 'Résumé',
    });
    expect(hasOwnTexts({ ...attrs, ...next })).toBe(false);
  });

  it('titre saisi ou importé : jamais touché par un aperçu, la valeur du site notée à côté', () => {
    const next = withPreview(preview('Nouveau titre du site'));
    expect('title' in next || 'description' in next).toBe(false);
    expect(next.siteTitle).toBe('Nouveau titre du site');
    const attrs = { url: SITE, title: 'Le mien', ...next };
    expect(shownTexts(attrs).title).toBe('Le mien');
  });

  it('note absente (bloc d’avant, ou retirée par une version d’avant) : texte tenu pour saisi', () => {
    const attrs = { url: SITE, title: 'Titre importé', description: 'Saisie' };
    expect(hasOwnTexts(attrs)).toBe(true);
    const next = withPreview(preview('Titre du site', 'Du site'));
    expect('title' in next || 'description' in next).toBe(false);
  });

  it('« rétablir » : seulement un texte saisi, et jamais pour l’effacer quand le site n’en a pas', () => {
    const noted = { url: SITE, siteTitle: 'Du site', siteDescription: null };
    expect(canRestore({ ...noted, title: 'Le mien' }, 'title')).toBe(true);
    expect(canRestore({ ...noted, title: null }, 'title')).toBe(false);
    expect(canRestore({ ...noted, title: 'Du site' }, 'title')).toBe(false);
    // Le site, déjà lu, n'a pas de description : la saisie reste.
    expect(canRestore({ ...noted, description: 'La mienne' }, 'description')).toBe(false);
    // Site jamais lu (bloc d'avant ce lot) : on ne sait pas, il faudra le lire.
    expect(canRestore({ url: SITE, description: 'La mienne' }, 'description')).toBe(true);
    expect(noteOf({ url: SITE }, 'title')).toBeUndefined();
    expect(noteOf(noted, 'description')).toBeNull();
    expect(siteTexts(preview('T', 'D'))).toEqual({ siteTitle: 'T', siteDescription: 'D' });
  });

  it('carte sans titre ni note du site (notes retirées par une version d’avant) : à relire', () => {
    const ready = { url: SITE, status: 'ready' };
    expect(lostSiteTexts(ready)).toBe(true);
    expect(lostSiteTexts({ ...ready, siteTitle: 'Du site' })).toBe(false);
    // Site lu, sans titre ni description : noté vide, pas relu à chaque ouverture.
    const read = { ...ready, ...siteTexts({ url: SITE }) };
    expect(read).toMatchObject({ siteTitle: '', siteDescription: '' });
    expect(lostSiteTexts(read)).toBe(false);
    expect(shownTexts(read)).toEqual({ title: null, description: null });
    // Un titre saisi se montre de toute façon ; une page illisible attend « Actualiser ».
    expect(lostSiteTexts({ ...ready, title: 'Le mien' })).toBe(false);
    expect(lostSiteTexts({ url: SITE, status: 'error' })).toBe(false);
  });

  it('aperçu à charger : `pending` (écrit par cette version) et `loading` (d’avant)', () => {
    expect(wantsPreview('pending')).toBe(true);
    expect(wantsPreview('loading')).toBe(true);
    for (const status of ['ready', 'error', undefined, 'autre'])
      expect(wantsPreview(status)).toBe(false);
  });
});
