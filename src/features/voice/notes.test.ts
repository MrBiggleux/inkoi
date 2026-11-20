// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';

const created: { title: string; parentId: string | null; content?: unknown }[] = [];
vi.mock('@/lib/backend', () => ({
  backend: {
    saveAttachment: vi.fn(async (_: Blob, name: string) => `id-${name}`),
    createPage: vi.fn(async (input: { title: string; parentId: string | null }) => {
      created.push({ ...input });
      return { id: `page-${created.length}`, ...input };
    }),
    updatePage: vi.fn(async (id: string, patch: { content: unknown }) => {
      created[created.length - 1].content = patch.content;
      return { id, ...patch };
    }),
  },
}));

const { importAudioFiles, isAudioFile, fileStem } = await import('./notes');

describe('import de dictaphone (#321)', () => {
  it('une note par fichier audio, datée, dans le dossier choisi', async () => {
    const files = [
      new File(['a'], 'REC001.MP3', {
        type: 'audio/mpeg',
        lastModified: Date.UTC(2026, 10, 18, 9),
      }),
      new File(['b'], 'notes.txt', { type: 'text/plain' }),
      new File(['c'], 'Réunion.m4a', { type: '', lastModified: Date.UTC(2026, 10, 19, 14) }),
    ];
    expect(files.map(isAudioFile)).toEqual([true, false, true]);
    const steps: number[] = [];
    const count = await importAudioFiles(files, 'folder-1', (done) => steps.push(done));
    expect(count).toBe(2);
    expect(steps.at(-1)).toBe(2);
    expect(created.map((p) => [p.title, p.parentId])).toEqual([
      ['REC001', 'folder-1'],
      ['Réunion', 'folder-1'],
    ]);
    const doc = created[0].content as { content: { type: string; attrs?: { id: string } }[] };
    expect(doc.content.map((b) => b.type)).toEqual(['paragraph', 'attachment']);
    expect(doc.content[1].attrs?.id).toBe('id-REC001.MP3');
    expect(fileStem('.mp3')).toBe('.mp3');
  });
});
