// Pages d'essai de la démo : images en pièces jointes (ADR 0020), dispositions des liens et des
// pièces jointes.
import { getSchema, type JSONContent } from '@tiptap/core';
import { describe, expect, it, vi } from 'vitest';
import { backend } from '@/lib/backend';
import { documentExtensions } from './extensions';
import { imageAttachment } from './imageSource';
import { attachmentLayoutOf, fileOf, previewKindOf } from '@/lib/attachmentLayout';
import { linkLayoutOf } from '@/lib/linkLayout';
import {
  attachedImagesSample,
  attachmentsSample,
  linkLayoutsSample,
  MISSING_SAMPLE_ATTACHMENT,
} from './samples';

describe('démo : page d’essai des images en pièces jointes', () => {
  it('contenu accepté par l’éditeur, pièces jointes servies par le moteur', async () => {
    // jsdom ne sait pas créer d'adresse `blob:`.
    vi.stubGlobal('URL', Object.assign(URL, { createObjectURL: () => 'blob:essai' }));
    const page = await attachedImagesSample();
    expect(page.kind).toBe('document');
    const content = page.content as JSONContent;
    const schema = getSchema(documentExtensions('page', true));
    expect(() => schema.nodeFromJSON(content).check()).not.toThrow();

    const images = (content.content ?? []).filter((n) => n.type === 'image').map((n) => n.attrs!);
    expect(images).toHaveLength(4);
    const [sized, natural, missing, inline] = images;
    // Avec légende et largeur réglée, puis à sa taille réelle : deux pièces jointes du moteur.
    expect(sized).toMatchObject({
      width: 60,
      caption: expect.any(String),
      alt: expect.any(String),
    });
    expect(natural.width).toBeUndefined();
    for (const attrs of [sized, natural]) {
      expect(attrs.src).toBeUndefined();
      expect(imageAttachment(attrs)).toMatch(/\.svg$/);
      await expect(backend.attachmentUrl(attrs.attachment as string)).resolves.toBe('blob:essai');
    }
    // Absente de l'appareil : identifiant bien formé, inconnu du moteur.
    expect(missing).toMatchObject({ attachment: MISSING_SAMPLE_ATTACHMENT, width: 60 });
    expect(imageAttachment(missing)).toBe(MISSING_SAMPLE_ATTACHMENT);
    await expect(backend.attachmentUrl(MISSING_SAMPLE_ATTACHMENT)).rejects.toMatchObject({
      code: 'invalidAttachment',
    });
    // Pour comparer : une image restée dans le contenu de la page.
    expect(inline.attachment).toBeUndefined();
    expect(inline.src).toMatch(/^data:image\/svg\+xml/);
    vi.unstubAllGlobals();
  });
});

describe('démo : page d’essai des liens et vidéos', () => {
  it('chaque disposition, aperçus déjà dans la page, contenu accepté par l’éditeur', () => {
    const page = linkLayoutsSample();
    const content = page.content as JSONContent;
    const schema = getSchema(documentExtensions('page', true));
    expect(() => schema.nodeFromJSON(content).check()).not.toThrow();
    const cards = (content.content ?? [])
      .filter((n) => n.type === 'linkPreview')
      .map((n) => n.attrs!);
    expect(new Set(cards.map((attrs) => linkLayoutOf(attrs)))).toEqual(
      new Set(['row', 'small', 'card', 'player']),
    );
    // Rien à charger à l'ouverture.
    expect(cards.every((attrs) => attrs.status === 'ready')).toBe(true);
  });
});

describe('démo : page d’essai des pièces jointes', () => {
  it('chaque disposition et chaque type d’aperçu, contenu accepté par l’éditeur', async () => {
    const content = (await attachmentsSample()).content as JSONContent;
    const schema = getSchema(documentExtensions('page', true));
    expect(() => schema.nodeFromJSON(content).check()).not.toThrow();
    const files = content.content!.filter((n) => n.type === 'attachment').map((n) => n.attrs!);
    expect(new Set(files.map(attachmentLayoutOf))).toEqual(new Set(['row', 'card', 'player']));
    expect(new Set(files.map((attrs) => previewKindOf(fileOf(attrs))))).toEqual(
      new Set(['pdf', 'audio', 'video', 'image', 'text', null]),
    );
  });
});
