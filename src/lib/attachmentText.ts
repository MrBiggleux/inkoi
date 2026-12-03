import { attachmentUrl } from './attachments';
import { attachmentSize } from './attachmentSize';

/** Octets lus au plus par l'aperçu d'un fichier de texte : le début du fichier, pas plus. */
export const TEXT_PREVIEW_LIMIT = 256 * 1024;

export class NotText extends Error {}

/**
 * Début d'un fichier joint, `limit` octets et un de plus au plus, et sa taille réelle. Seul le début
 * est demandé (`asset:` lit sinon tout le fichier). Un refus (fichier vide, moteur sans lecture
 * partielle) ne fait lire le fichier en entier que s'il tient dans la limite.
 */
async function readStart(
  url: string,
  limit: number,
): Promise<{ bytes: Uint8Array; total: number }> {
  const response = await fetch(url, { headers: { Range: `bytes=0-${limit}` } }).catch(async () => {
    const size = await attachmentSize(url);
    if (size === null || size > limit) throw new Error('partial');
    return fetch(url);
  });
  if (!response.ok) throw new Error(String(response.status));
  const header = (name: string) => response.headers.get(name) ?? '';
  const total = Number(header('content-range').split('/')[1] ?? header('content-length')) || 0;
  const reader = response.body?.getReader();
  if (!reader) return { bytes: new Uint8Array(await response.arrayBuffer()), total };
  const chunks: Uint8Array[] = [];
  let size = 0;
  while (size <= limit) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
    size += value.length;
  }
  void reader.cancel().catch(() => undefined);
  const bytes = new Uint8Array(size);
  let at = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, at);
    at += chunk.length;
  }
  return { bytes, total };
}

/**
 * Texte d'octets lus : UTF-8, UTF-16 annoncé par son en-tête, sinon Windows-1252 (CSV d'un tableur
 * en français). `cut` : le dernier caractère peut être coupé. Un fichier binaire est refusé.
 */
export function decodeText(bytes: Uint8Array, cut = false): string {
  const utf16 =
    bytes[0] === 0xff && bytes[1] === 0xfe
      ? 'utf-16le'
      : bytes[0] === 0xfe && bytes[1] === 0xff
        ? 'utf-16be'
        : null;
  if (utf16) return new TextDecoder(utf16).decode(bytes, { stream: cut });
  if (bytes.includes(0)) throw new NotText();
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes, { stream: cut });
  } catch {
    return new TextDecoder('windows-1252').decode(bytes);
  }
}

/** Début du texte d'une pièce jointe ; `cut` : le fichier, de `total` octets, est plus long. */
export async function attachmentText(
  id: string,
  limit = TEXT_PREVIEW_LIMIT,
): Promise<{ text: string; cut: boolean; total: number }> {
  const { bytes, total } = await readStart(await attachmentUrl(id), limit);
  const cut = bytes.length > limit;
  return { text: decodeText(cut ? bytes.subarray(0, limit) : bytes, cut), cut, total };
}
