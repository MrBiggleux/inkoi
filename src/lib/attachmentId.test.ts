// Identifiants et chemins des pièces jointes, mêmes règles que le cœur (`is_attachment_id`,
// `new_attachment_id`).
import { describe, expect, it, vi } from 'vitest';
import {
  attachmentPathResolver,
  imageTypeOfId,
  isAttachmentId,
  newAttachmentId,
} from './attachmentId';

const refuse = (id: string) => new Error(`invalidAttachment : ${id}`);

describe('identifiants de pièces jointes', () => {
  it('même règle que le cœur', () => {
    expect(isAttachmentId('3f2a6c1e-0b7d-4c55-9a51-2d2f0c9a6b11.pdf')).toBe(true);
    expect(isAttachmentId('3f2a6c1e-0b7d-4c55-9a51-2d2f0c9a6b11')).toBe(true);
    for (const bad of ['', '.cache', '../a.png', 'a/b.png', 'a\\b.png', 'a..b', 'é.png', 'a b'])
      expect(isAttachmentId(bad), bad).toBe(false);
    expect(isAttachmentId('a'.repeat(64))).toBe(true);
    expect(isAttachmentId('a'.repeat(65))).toBe(false);
  });

  it("type d'image lu sur l'extension de l'identifiant", () => {
    expect(imageTypeOfId('3f2a6c1e-0b7d-4c55-9a51-2d2f0c9a6b11.png')).toBe('image/png');
    expect(imageTypeOfId('photo.JPG')).toBe('image/jpeg');
    expect(imageTypeOfId('dessin.svg')).toBe('image/svg+xml');
    // Ni un fichier d'un autre type, ni un identifiant sans extension.
    expect(imageTypeOfId('notes.pdf')).toBeNull();
    expect(imageTypeOfId('3f2a6c1e-0b7d-4c55-9a51-2d2f0c9a6b11')).toBeNull();
    expect(imageTypeOfId('png')).toBeNull();
  });

  it('nouvel identifiant : `uuid.ext`, extension assainie, comme `new_attachment_id`', () => {
    const uuid = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}';
    expect(newAttachmentId('Mon fichier.PDF')).toMatch(new RegExp(`^${uuid}\\.pdf$`));
    expect(newAttachmentId('photo.de.vacances.JPeG')).toMatch(new RegExp(`^${uuid}\\.jpeg$`));
    expect(newAttachmentId('sans extension')).toMatch(new RegExp(`^${uuid}$`));
    // Lettres et chiffres ASCII seulement, huit au plus.
    expect(newAttachmentId('a.t@r/.g-z')).toMatch(new RegExp(`^${uuid}\\.gz$`));
    expect(newAttachmentId('a.extensiontroplongue')).toMatch(new RegExp(`^${uuid}\\.extensio$`));
    expect(newAttachmentId('a.été')).toMatch(new RegExp(`^${uuid}\\.t$`));
    expect(newAttachmentId('a.')).toMatch(new RegExp(`^${uuid}$`));
    for (const name of ['x.png', 'sans', '../../evasion.sh', 'a.é'])
      expect(isAttachmentId(newAttachmentId(name)), name).toBe(true);
    expect(newAttachmentId('x.png')).not.toBe(newAttachmentId('x.png'));
  });
});

describe('chemins des pièces jointes', () => {
  // Le moteur rend `<dossier><séparateur><identifiant>` (`attachments_path`).
  const engine = (folder: string) => vi.fn(async (id: string) => `${folder}${id}`);

  it('cinquante images : une seule demande au moteur', async () => {
    const ask = engine('/Users/moi/Library/Inkoi/attachments/');
    const path = attachmentPathResolver(ask, refuse);
    const ids = Array.from({ length: 50 }, (_, i) => `image-${i}.png`);
    // Toutes demandées en même temps, comme à l'ouverture d'un document.
    const paths = await Promise.all(ids.map(path));
    expect(paths).toEqual(ids.map((id) => `/Users/moi/Library/Inkoi/attachments/${id}`));
    expect(ask).toHaveBeenCalledTimes(1);
    // Document suivant : plus aucune demande.
    expect(await path('autre.jpg')).toBe('/Users/moi/Library/Inkoi/attachments/autre.jpg');
    expect(ask).toHaveBeenCalledTimes(1);
  });

  it('chemins Windows', async () => {
    const path = attachmentPathResolver(engine('C:\\Users\\moi\\Inkoi\\attachments\\'), refuse);
    await path('a.png');
    expect(await path('b.png')).toBe('C:\\Users\\moi\\Inkoi\\attachments\\b.png');
  });

  it('identifiant invalide : refusé ici, sans rien demander au moteur', async () => {
    const ask = engine('/attachments/');
    const path = attachmentPathResolver(ask, refuse);
    for (const bad of ['../../secret', 'a/b.png', '', '.env'])
      await expect(path(bad)).rejects.toThrow('invalidAttachment');
    expect(ask).not.toHaveBeenCalled();
    // Même une fois le dossier connu.
    await path('a.png');
    await expect(path('../a.png')).rejects.toThrow('invalidAttachment');
    expect(ask).toHaveBeenCalledTimes(1);
  });

  it('échec du moteur : rien n’est gardé, la demande suivante repart', async () => {
    const ask = vi
      .fn<(id: string) => Promise<string>>()
      .mockRejectedValueOnce(new Error('io'))
      .mockImplementation(async (id) => `/attachments/${id}`);
    const path = attachmentPathResolver(ask, refuse);
    await expect(path('a.png')).rejects.toThrow('io');
    expect(await path('b.png')).toBe('/attachments/b.png');
    expect(ask).toHaveBeenCalledTimes(2);
  });

  it('réponse inattendue du moteur : refusée plutôt que devinée', async () => {
    const path = attachmentPathResolver(async () => '/ailleurs/fichier', refuse);
    await expect(path('a.png')).rejects.toThrow('invalidAttachment');
  });
});
