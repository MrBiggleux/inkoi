// @vitest-environment node
// En jsdom, `TextEncoder` rend un `Uint8Array` d'un autre royaume que celui de la page : fflate le
// prendrait pour un dossier. Le navigateur n'a qu'un royaume, le test tourne donc sous Node.
import { readFileSync } from 'node:fs';
import { strToU8, unzipSync, zipSync } from 'fflate';
import { describe, expect, it } from 'vitest';
import {
  archiveFileName,
  buildArchive,
  isAttachmentId,
  readArchive,
  withoutSecrets,
} from './archive';
import type { Page } from './types';

/** Archive écrite par le cœur Rust (`crates/inkoi-core/tests/fixtures/`). */
const fromCore = (name: string) =>
  new Uint8Array(
    readFileSync(new URL(`../../crates/inkoi-core/tests/fixtures/${name}`, import.meta.url)),
  );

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
      'manifest.json': strToU8(JSON.stringify({ format: 'notylus-archive', version: 3 })),
    });
    expect(() => readArchive(future)).toThrow(
      expect.objectContaining({ code: 'unsupportedArchive', subject: '3' }),
    );
  });

  // États Yjs des tableaux blancs (#656) : l'application les met dans son archive, qui passe à la
  // version 2. Les deux archives lues ici sont écrites par le cœur Rust.
  it('lit l’archive au format 2 du cœur, et l’index de ses états', () => {
    const archive = readArchive(fromCore('archive-avec-etats.zip'));
    expect(archive.manifest).toMatchObject({ version: 2, pages: 2, states: 3 });
    const board = archive.pages.find((p) => p.kind === 'whiteboard')!;
    expect(archive.pages.map((p) => p.kind).sort()).toEqual(['document', 'whiteboard']);
    // L'enveloppe, puis une région par état : `<tableau>` et `<tableau>@<rx>,<ry>`.
    expect(archive.states?.map((s) => s.id)).toEqual([
      board.id,
      `${board.id}@0,0`,
      `${board.id}@2,-2`,
    ]);
    const files = unzipSync(fromCore('archive-avec-etats.zip'));
    for (const state of archive.states ?? [])
      expect(files[state.file]?.byteLength, state.file).toBe(state.size);
  });

  it('lit l’archive d’une version d’avant : version 1, aucun état', () => {
    const archive = readArchive(fromCore('archive-avant-656.zip'));
    expect(archive.manifest.version).toBe(1);
    expect(archive.manifest.states).toBeUndefined();
    expect(archive.states).toEqual([]);
    expect(archive.pages.some((p) => p.kind === 'whiteboard')).toBe(true);
  });

  it('n’écrit jamais d’état : son archive reste à la version 1, celle des versions publiées', () => {
    const board = { ...page('t', null), kind: 'whiteboard', content: { schema: 1, items: [] } };
    const { bytes, manifest } = buildArchive(
      { pages: [board as unknown as Page], settings: {}, attachments: [] },
      'test',
    );
    expect(manifest.version).toBe(1);
    expect('states' in manifest).toBe(false);
    expect(Object.keys(unzipSync(bytes)).sort()).toEqual([
      'attachments.json',
      'manifest.json',
      'pages.json',
      'settings.json',
    ]);
    expect(readArchive(bytes).states).toEqual([]);
  });

  it('un index des états illisible n’empêche pas de lire les pages', () => {
    const broken = zipSync({
      'manifest.json': strToU8(JSON.stringify({ format: 'notylus-archive', version: 2 })),
      'pages.json': strToU8(JSON.stringify([page('a', null)])),
      'states.json': strToU8('[{ "id": '),
    });
    const archive = readArchive(broken);
    expect(archive.pages).toHaveLength(1);
    expect(archive.states).toEqual([]);
  });

  it('noms de fichiers sûrs', () => {
    expect(archiveFileName(new Date('2026-10-30T12:00:00Z'))).toBe('inkoi-2026-10-30.zip');
    expect(isAttachmentId('3f2a-b.png')).toBe(true);
    for (const id of ['', '.cache', 'a/b', 'a\\b', '..', 'x'.repeat(65)])
      expect(isAttachmentId(id)).toBe(false);
  });
});
