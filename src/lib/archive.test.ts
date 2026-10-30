// @vitest-environment node
// En jsdom, `TextEncoder` rend un `Uint8Array` d'un autre royaume que celui de la page : fflate le
// prendrait pour un dossier. Le navigateur n'a qu'un royaume, le test tourne donc sous Node.
import { strToU8, zipSync } from 'fflate';
import { describe, expect, it } from 'vitest';
import {
  archiveFileName,
  buildArchive,
  isAttachmentId,
  readArchive,
  withoutSecrets,
} from './archive';
import type { Page } from './types';

const page = (id: string, parentId: string | null): Page =>
  ({
    id,
    parentId,
    title: `Page ${id}`,
    kind: 'document',
    content: { blocks: [{ type: 'paragraph', text: 'é ✦' }] },
  }) as unknown as Page;

describe('archive « toutes mes données »', () => {
  it('aller-retour sans perte', () => {
    const data = new Uint8Array([0, 1, 2, 255]);
    const { bytes, manifest } = buildArchive(
      {
        pages: [page('a', null), page('b', 'a')],
        settings: { 'ui.theme': 'ardoise' },
        attachments: [
          { id: 'img-1.png', name: 'photo.png', data },
          { id: '../evasion', name: 'x', data },
        ],
      },
      'test',
    );
    expect(manifest).toMatchObject({ format: 'notylus-archive', version: 1, pages: 2 });
    // Un identifiant qui sortirait du dossier des pièces jointes n'entre pas dans l'archive.
    expect(manifest.attachments).toBe(1);

    const back = readArchive(bytes);
    expect(back.pages).toEqual([page('a', null), page('b', 'a')]);
    expect(back.settings).toEqual({ 'ui.theme': 'ardoise' });
    expect(back.attachments).toEqual([{ id: 'img-1.png', name: 'photo.png', data }]);
  });

  it('aucune clé d’IA dans les réglages exportés', () => {
    expect(
      withoutSecrets({
        'ai.provider': { provider: 'anthropic', model: 'm', apiKey: 'sk-ant-x', hasKey: true },
        'ui.theme': 'brume',
      }),
    ).toEqual({ 'ai.provider': { provider: 'anthropic', model: 'm' }, 'ui.theme': 'brume' });
  });

  it('refuse un autre fichier ou une version plus récente', () => {
    expect(() => readArchive(strToU8('pas un zip'))).toThrow(
      expect.objectContaining({ code: 'notAnArchive' }),
    );
    expect(() => readArchive(zipSync({ 'notes.txt': strToU8('x') }))).toThrow(
      expect.objectContaining({ code: 'notAnArchive' }),
    );
    const future = zipSync({
      'manifest.json': strToU8(JSON.stringify({ format: 'notylus-archive', version: 2 })),
    });
    expect(() => readArchive(future)).toThrow(
      expect.objectContaining({ code: 'unsupportedArchive', subject: '2' }),
    );
  });

  it('noms de fichiers sûrs', () => {
    expect(archiveFileName(new Date('2026-10-30T12:00:00Z'))).toBe('notylus-2026-10-30.zip');
    expect(isAttachmentId('3f2a-b.png')).toBe(true);
    for (const id of ['', '.cache', 'a/b', 'a\\b', '..', 'x'.repeat(65)])
      expect(isAttachmentId(id)).toBe(false);
  });
});
