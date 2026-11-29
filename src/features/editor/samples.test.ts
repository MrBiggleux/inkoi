// Page d'essai de la démo : images en pièces jointes (ADR 0020).
import { getSchema, type JSONContent } from '@tiptap/core';
import { describe, expect, it, vi } from 'vitest';
import { backend } from '@/lib/backend';
import { documentExtensions } from './extensions';
import { imageAttachment } from './imageSource';
import { attachedImagesSample, MISSING_SAMPLE_ATTACHMENT } from './samples';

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
