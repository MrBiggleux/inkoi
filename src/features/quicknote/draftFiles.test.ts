// Brouillon de la note rapide et pièces jointes (M2.2) : ses enregistrements, écrits dans le
// dossier avant la note, sont dits au cœur par un réglage, sinon ils y paraîtraient orphelins.
import { afterEach, describe, expect, it } from 'vitest';
import { backend } from '@/lib/backend';
import {
  DRAFT_FILES_KEY,
  DRAFT_KEY,
  draftFiles,
  readStoredDraft,
  recordDraftFiles,
} from './draftFiles';

afterEach(() => localStorage.removeItem(DRAFT_KEY));

const recording = (id: string) => ({ id, name: `${id}.webm`, mime: 'audio/webm', size: 10 });

describe('brouillon de la note rapide', () => {
  it('lit les identifiants des enregistrements, même d’un brouillon abîmé', () => {
    expect(draftFiles({ audio: [recording('a'), recording('b')] })).toEqual(['a', 'b']);
    expect(draftFiles(null)).toEqual([]);
    expect(draftFiles({ audio: 'rien' as never })).toEqual([]);
    expect(draftFiles({ audio: [null, { id: 3 }, recording('c')] as never })).toEqual(['c']);
  });

  it('dit au cœur les enregistrements du brouillon enregistré', async () => {
    localStorage.setItem(
      DRAFT_KEY,
      JSON.stringify({ title: '', text: 'Idée', target: null, audio: [recording('x')] }),
    );
    expect(readStoredDraft()?.text).toBe('Idée');
    await recordDraftFiles();
    expect(await backend.getSetting(DRAFT_FILES_KEY)).toEqual(['x']);
    localStorage.setItem(DRAFT_KEY, '{abîmé');
    expect(readStoredDraft()).toBeNull();
    await recordDraftFiles();
    expect(await backend.getSetting(DRAFT_FILES_KEY)).toEqual([]);
  });
});
