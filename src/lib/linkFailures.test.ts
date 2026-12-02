// Échecs d'aperçu de lien (hors ligne) : pause par adresse, levée au retour du réseau, bornée.
import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/lib/backend', async (original) => {
  const actual = await original<typeof import('@/lib/backend')>();
  return {
    ...actual,
    backend: {
      ...actual.backend,
      linkPreview: vi.fn(async () => Promise.reject(new Error('hors ligne'))),
    },
  };
});

import { backend } from '@/lib/backend';
import {
  fetchLinkPreview,
  FAILURE_PAUSE_MS,
  forgetLinkFailures,
  knownPreview,
  linkFailureCount,
} from './links';

afterEach(() => {
  vi.restoreAllMocks();
  forgetLinkFailures();
});

const fail = (url: string, refresh = false) => fetchLinkPreview(url, refresh).catch(() => 'échec');

describe('aperçus de lien : échecs', () => {
  it('une adresse en échec n’est pas redemandée pendant la pause ; « Actualiser » passe outre', async () => {
    vi.mocked(backend.linkPreview).mockClear();
    await fail('https://exemple.org/a');
    await fail('https://exemple.org/a');
    expect(backend.linkPreview).toHaveBeenCalledTimes(1);
    await fail('https://exemple.org/a', true);
    expect(backend.linkPreview).toHaveBeenCalledTimes(2);
    // Réseau revenu : la pause est levée.
    forgetLinkFailures();
    await fail('https://exemple.org/a');
    expect(backend.linkPreview).toHaveBeenCalledTimes(3);
  });

  it('les échecs plus vieux que la pause sont oubliés : la liste reste bornée', async () => {
    const start = Date.now();
    const now = vi.spyOn(Date, 'now').mockReturnValue(start);
    for (let i = 0; i < 50; i++) await fail(`https://exemple.org/${i}`);
    expect(linkFailureCount()).toBe(50);
    now.mockReturnValue(start + FAILURE_PAUSE_MS + 1);
    await fail('https://exemple.org/dernier');
    expect(linkFailureCount()).toBe(1);
  });

  it('une actualisation en échec oublie la réponse d’avant : passé la pause, l’issue n’est plus connue', async () => {
    const url = 'https://exemple.org/oubliee';
    vi.mocked(backend.linkPreview).mockResolvedValueOnce({ url, title: 'Titre' });
    await fetchLinkPreview(url);
    expect(knownPreview(url)).toBe(true);
    await fail(url, true);
    const now = vi.spyOn(Date, 'now').mockReturnValue(Date.now() + FAILURE_PAUSE_MS + 1);
    expect(knownPreview(url)).toBe(false);
    now.mockRestore();
  });
});
