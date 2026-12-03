import { describe, expect, it, vi } from 'vitest';
import { backend } from '@/lib/backend';
import { insertTranscript, withTranscript } from './insertTranscript';

const transcript = { language: 'fr', segments: [{ start: 0, end: 900, text: 'Bonjour' }] };
const sound = { type: 'attachment', attrs: { id: 's' } };
const added = { type: 'transcript', attrs: { attachmentId: 's', ...transcript } };
const text = { type: 'paragraph' };
const doc = (...content: object[]) => ({ type: 'doc', content });

describe('transcription posée sous le son', () => {
  it('à sa place, dans une colonne comme dans la page', () => {
    expect(withTranscript(doc(text, sound, text), 's', transcript)).toEqual(
      doc(text, sound, added, text),
    );
    const column = (...content: object[]) => ({ type: 'column', content });
    expect(withTranscript(doc(column(text), column(sound)), 's', transcript)).toEqual(
      doc(column(text), column(sound, added)),
    );
  });

  it('sous l’encart où le son a été rangé : un encart n’accepte que des fichiers', () => {
    const box = { type: 'fileBox', content: [sound, { type: 'attachment', attrs: { id: 'x' } }] };
    expect(withTranscript(doc(box, text), 's', transcript)).toEqual(doc(box, added, text));
  });

  it('rien ne change si le son n’y est plus, ou s’il est déjà transcrit', () => {
    for (const content of [doc(text), doc(sound, added), null])
      expect(withTranscript(content, 's', transcript)).toBe(content);
  });

  it('dans le contenu d’une ligne de base, sa fiche fermée', async () => {
    const { id: pageId } = await backend.createPage(
      { kind: 'database', parentId: null, title: 'Base', icon: null },
      null,
    );
    await backend.updatePage(pageId, {
      content: {
        properties: [{ id: 't', name: 'Nom', type: 'title' }],
        rows: [{ id: 'r', cells: { t: 'Un' }, content: doc(sound) }],
        views: [{ id: 'v', name: 'Tout', type: 'table' }],
        activeViewId: 'v',
      },
    });
    await insertTranscript({ pageId, rowId: 'r', attachmentId: 's' }, transcript);
    expect(await backend.getRowContent(pageId, 'r')).toMatchObject(doc(sound, added));
    // Déjà transcrite : la fiche n'est pas réécrite pour rien.
    const write = vi.spyOn(backend, 'setRowContent');
    await insertTranscript({ pageId, rowId: 'r', attachmentId: 's' }, transcript);
    expect(write).not.toHaveBeenCalled();
  });
});
