import { describe, expect, it } from 'vitest';
import {
  attachmentLayoutOf,
  attachmentLayoutsFor,
  fileOf,
  MAX_THUMBNAIL_PDF,
  previewKindOf,
  thumbKindOf,
} from './attachmentLayout';

const file = (name: string, mime = '', size = 10) => ({
  id: `0000.${name.split('.').pop()}`,
  name,
  mime,
  size,
});
const PDF = file('plan.pdf', 'application/pdf');
const SOUND = file('note.webm', 'audio/webm');
const VIDEO = file('film.mp4', 'video/mp4');
const PHOTO = file('photo.jpg', 'image/jpeg');
const ZIP = file('photos.zip', 'application/zip');
const CSV = file('budget.csv', 'text/csv');

describe('disposition d’une pièce jointe', () => {
  it('sans choix : l’allure d’avant, le lecteur s’il y en a un, sinon la ligne', () => {
    for (const ref of [PDF, SOUND, VIDEO, PHOTO]) {
      expect(attachmentLayoutOf(ref)).toBe('player');
      expect(attachmentLayoutOf({ ...ref, layout: null })).toBe('player');
    }
    for (const ref of [ZIP, CSV]) expect(attachmentLayoutOf(ref)).toBe('row');
  });

  it('le lecteur n’est offert qu’aux types qui en ont un', () => {
    for (const ref of [PDF, SOUND, VIDEO, PHOTO])
      expect(attachmentLayoutsFor(ref)).toEqual(['row', 'card', 'player']);
    for (const ref of [ZIP, CSV]) expect(attachmentLayoutsFor(ref)).toEqual(['row', 'card']);
  });

  it('choix connu : gardé ; inconnu (version plus récente) ou impossible : celle d’avant', () => {
    for (const layout of ['row', 'card', 'player'])
      expect(attachmentLayoutOf({ ...PDF, layout })).toBe(layout);
    expect(attachmentLayoutOf({ ...ZIP, layout: 'player' })).toBe('row');
    expect(attachmentLayoutOf({ ...PDF, layout: 'small' })).toBe('player');
    expect(attachmentLayoutOf({ ...PDF, layout: 7 })).toBe('player');
    expect(attachmentLayoutOf({ ...ZIP, layout: 'mosaïque' })).toBe('row');
  });

  it('attributs abîmés ou bloc vide : aucune erreur', () => {
    expect(fileOf({ id: null, name: 3, size: 'x' })).toEqual({
      id: '',
      name: '',
      mime: '',
      size: 0,
    });
    expect(attachmentLayoutOf({ id: null })).toBe('row');
  });
});

describe('aperçu et vignette d’une pièce jointe', () => {
  it('ce que la WebView sait montrer ; rien pour la bureautique et les archives', () => {
    expect([PDF, SOUND, VIDEO, PHOTO, CSV].map(previewKindOf)).toEqual([
      'pdf',
      'audio',
      'video',
      'image',
      'text',
    ]);
    expect(previewKindOf(file('logo.svg', 'image/svg+xml'))).toBe('image');
    for (const name of ['photos.zip', 'lettre.docx', 'compte.xlsx', 'outil.exe'])
      expect(previewKindOf(file(name))).toBeNull();
  });

  it('le type se lit sur le fichier enregistré, pas sur le nom du document', () => {
    // Une page HTML qui se dit PDF n'entre jamais dans le cadre d'un PDF : son texte, au plus.
    expect(previewKindOf({ id: '0000.html', name: 'a.pdf', mime: 'application/pdf' })).toBe('text');
    expect(previewKindOf({ id: '0000.zip', name: 'a.pdf', mime: 'application/pdf' })).toBeNull();
    // Un fichier TypeScript, que les navigateurs prennent pour une vidéo.
    expect(previewKindOf(file('main.ts', 'video/mp2t'))).toBe('text');
    expect(previewKindOf({ id: '0000', name: 'LISEZMOI', mime: 'text/plain' })).toBe('text');
  });

  it('vignette : PDF, vidéo, image ; pas un PDF trop gros, qu’il faudrait lire en entier', () => {
    expect([PDF, SOUND, VIDEO, PHOTO, CSV].map(thumbKindOf)).toEqual([
      'pdf',
      null,
      'video',
      'image',
      null,
    ]);
    expect(thumbKindOf({ ...PDF, size: MAX_THUMBNAIL_PDF + 1 })).toBeNull();
  });
});
