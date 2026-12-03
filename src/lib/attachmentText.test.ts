import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('./attachments', () => ({ attachmentUrl: async (id: string) => `asset://${id}` }));

import { attachmentText, decodeText, NotText } from './attachmentText';

const utf8 = (text: string) => new TextEncoder().encode(text);
/** Comme `asset:` (Tauri) : lecture partielle, taille par `HEAD`, refus sur un fichier vide. */
const serve = (content: string, partial = true) => {
  const bytes = utf8(content);
  const whole = vi.fn();
  const fetched = vi.fn(async (_url: string, init?: RequestInit) => {
    const range = (init?.headers as Record<string, string> | undefined)?.Range;
    const length = { 'content-length': String(bytes.length) };
    if (init?.method === 'HEAD') return new Response(null, { headers: length });
    if (range) {
      if (!partial || !bytes.length) throw new TypeError('Load failed');
      const part = bytes.slice(0, Number(range.split('-')[1]) + 1);
      const headers = { 'content-range': `bytes 0-${part.length - 1}/${bytes.length}` };
      return new Response(part, { status: 206, headers });
    }
    whole();
    return new Response(bytes, { headers: length });
  });
  vi.stubGlobal('fetch', fetched);
  return whole;
};
afterEach(() => vi.unstubAllGlobals());

describe('texte d’une pièce jointe', () => {
  it('UTF-8, CSV d’un tableur en Windows-1252, UTF-16 ; un fichier binaire est refusé', () => {
    expect(decodeText(utf8('prévu'))).toBe('prévu');
    expect(decodeText(Uint8Array.of(0x70, 0x72, 0xe9, 0x76, 0x75))).toBe('prévu');
    expect(decodeText(Uint8Array.of(0xff, 0xfe, 0xe9, 0))).toBe('é');
    expect(() => decodeText(Uint8Array.of(80, 75, 0, 4))).toThrow(NotText);
  });

  it('le début seulement, sans couper un caractère, et la taille réelle du fichier', async () => {
    const whole = serve('é'.repeat(5000));
    const read = await attachmentText('a.txt', 251);
    expect(read).toEqual({ text: 'é'.repeat(125), cut: true, total: 10_000 });
    expect(whole).not.toHaveBeenCalled();
  });

  it('fichier court ou vide : lu en entier', async () => {
    serve('abc');
    expect(await attachmentText('a.txt', 10)).toEqual({ text: 'abc', cut: false, total: 3 });
    serve('');
    expect(await attachmentText('a.txt', 10)).toMatchObject({ text: '', cut: false });
  });

  it('sans lecture partielle : un gros fichier n’est jamais lu en entier', async () => {
    const whole = serve('a'.repeat(30), false);
    await expect(attachmentText('a.txt', 10)).rejects.toThrow();
    expect(whole).not.toHaveBeenCalled();
    expect(await attachmentText('a.txt', 100)).toMatchObject({ text: 'a'.repeat(30), cut: false });
  });

  it('lecture partielle ignorée (réponse entière) : elle s’arrête à la limite', async () => {
    let read = 0;
    const body = new ReadableStream<Uint8Array>(
      { pull: (controller) => (read++, controller.enqueue(utf8('a'.repeat(100)))) },
      { highWaterMark: 0 },
    );
    vi.stubGlobal('fetch', async () => new Response(body));
    expect((await attachmentText('a.txt', 250)).text).toHaveLength(250);
    expect(read).toBeLessThan(6);
  });
});
