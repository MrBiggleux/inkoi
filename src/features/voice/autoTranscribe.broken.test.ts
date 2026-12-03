// Module qui ne se charge pas (fichier de l'application manquant) : la note échoue et la file
// continue, sans repartir en boucle.
import { expect, it, vi } from 'vitest';
import { backend } from '@/lib/backend';
import { autoTranscribe, useAutoTranscribe } from './autoTranscribe';

let loads = 0;
vi.mock('./insertTranscript', () => {
  // i18n-ignore : erreur d'un test.
  if (++loads > 50) throw new Error('boucle');
  throw new Error('module introuvable');
});

it('chaque note échoue une fois, son son n’est pas lu', async () => {
  const run = vi.spyOn(backend, 'transcribeRun');
  useAutoTranscribe.setState({ prefs: { enabled: true, model: 'base', language: 'fr' }, jobs: [] });
  autoTranscribe(['a', 'b'].map((attachmentId) => ({ pageId: 'p', attachmentId })));
  await vi.waitFor(() =>
    expect(useAutoTranscribe.getState().jobs.map((job) => job.state)).toEqual(['failed', 'failed']),
  );
  expect(run).not.toHaveBeenCalled();
});
