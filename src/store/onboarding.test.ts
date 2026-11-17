import { beforeEach, describe, expect, it, vi } from 'vitest';
import { APP_VERSION, parseChangelog, RELEASES, releasesSince } from '@/lib/releaseNotes';

const settings = new Map<string, unknown>();
vi.mock('@/lib/backend', () => ({
  backend: {
    getSetting: async (key: string) => settings.get(key) ?? null,
    setSetting: async (key: string, value: unknown) => void settings.set(key, value),
  },
}));

const { useOnboarding } = await import('./onboarding');
const { useHelp, greetAfterUpdate } = await import('./help');

// Une version publiée : celle installée (les notes de version de démonstration).
const releases = parseChangelog(`## ${APP_VERSION} (2026-11-17)\n\n### ✨ Nouveautés\n\n* aide\n`);

beforeEach(() => {
  settings.clear();
  useOnboarding.setState({ loaded: false, seenVersion: null, releaseNotes: true });
  useHelp.setState({ open: false, whatsNew: false });
});

describe('nouveautés après une mise à jour (#74)', () => {
  it('nouvelle installation : rien, la version est notée', async () => {
    expect(await useOnboarding.getState().greet(releases)).toBe(false);
    expect(settings.get('ui.onboarding')).toEqual({ seenVersion: APP_VERSION, releaseNotes: true });
  });

  it('mise à jour : les nouveautés, notées comme vues à la fermeture', async () => {
    settings.set('ui.onboarding', { seenVersion: '0.0.1', releaseNotes: true });
    expect(await useOnboarding.getState().greet(releases)).toBe(true);
    expect(useOnboarding.getState().previousVersion).toBe('0.0.1');
    // Pas encore notée : si l'application s'arrête, elles reviennent.
    expect(settings.get('ui.onboarding')).toMatchObject({ seenVersion: '0.0.1' });
    useHelp.getState().showWhatsNew();
    useHelp.getState().close(true);
    expect(settings.get('ui.onboarding')).toEqual({
      seenVersion: APP_VERSION,
      releaseNotes: false,
    });
  });

  it('installation d’avant les notes (une page déjà ouverte) : les nouveautés', async () => {
    settings.set('ui.lastPage', 'page-1');
    expect(await useOnboarding.getState().greet(releases)).toBe(true);
  });

  it('« ne plus montrer » : plus rien aux mises à jour suivantes', async () => {
    settings.set('ui.onboarding', { seenVersion: '0.0.1', releaseNotes: false });
    expect(await useOnboarding.getState().greet(releases)).toBe(false);
    expect(useOnboarding.getState().releaseNotes).toBe(false);
  });

  it('ouvre l’aide sur les notes seulement s’il y en a pour cette version', async () => {
    settings.set('ui.onboarding', { seenVersion: '0.0.1', releaseNotes: true });
    await greetAfterUpdate();
    // Notes du dépôt (CHANGELOG.md) : aucune tant que la première version n'est pas publiée.
    const hasNotes = releasesSince(RELEASES, '0.0.1', APP_VERSION).length > 0;
    expect(useHelp.getState().open).toBe(hasNotes);
    if (hasNotes) expect(useHelp.getState().topic).toBe('releases');
  });
});
