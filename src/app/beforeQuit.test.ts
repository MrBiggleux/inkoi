// Avant de quitter : tout ce qui attend est lancé (une étape qui échoue n'arrête pas les autres),
// puis on attend ses écritures, la fin des gels et les écritures encore en vol.
import { beforeEach, describe, expect, it, vi } from 'vitest';
import appSource from './App.tsx?raw';

const calls: string[] = [];
const gates: Record<string, () => void> = {};
const gate = (name: string) =>
  new Promise<void>((resolve) => {
    gates[name] = () => {
      calls.push(`${name} fini`);
      resolve();
    };
  });
let failing: string | null = null;
const step = (name: string, result: () => unknown) => () => {
  calls.push(name);
  if (failing === name) throw new Error(name);
  return result();
};
vi.mock('@/lib/hooks', () => ({
  startPendingSaves: step('saisies et enregistrements', () => ({ started: gate('livre') })),
  heldWritesSettled: step('retenues', () => gate('retenue')),
}));
vi.mock('@/store/home', () => ({
  useHome: { getState: () => ({ flush: step('accueil', () => Promise.resolve()) }) },
}));
vi.mock('@/features/voice/recorder', () => ({
  drainRecordings: step('note vocale', () => Promise.resolve()),
}));
vi.mock('@/features/editor/editorFreeze', () => ({
  freezesOver: step('gels', () => gate('gel')),
}));
vi.mock('@/lib/backend/writesInFlight', () => ({
  writesSettled: step('écritures en vol', () => Promise.resolve()),
}));

const { prepareToQuit } = await import('./beforeQuit');
const tick = () => new Promise((resolve) => setTimeout(resolve, 0));

beforeEach(() => {
  calls.length = 0;
  failing = null;
});

describe('prepareToQuit', () => {
  it('attend ce que les enregistrements ont lancé (un livre lit avant d’écrire), les gels, puis les retenues d’une base', async () => {
    let done = false;
    const ready = prepareToQuit().then(() => (done = true));
    await tick();
    expect(calls).toEqual(['saisies et enregistrements', 'accueil', 'note vocale']);
    gates.livre();
    await tick();
    expect(calls.at(-1)).toBe('gels');
    expect(done).toBe(false);
    gates.gel();
    await tick();
    // Un titre renommé pendant le déplacement d'une image : il part à la fin du geste.
    expect(calls.slice(-2)).toEqual(['gel fini', 'retenues']);
    expect(done).toBe(false);
    gates.retenue();
    await ready;
    expect(calls.slice(-2)).toEqual(['retenue fini', 'écritures en vol']);
  });

  it('une étape qui lève n’empêche ni les suivantes ni l’attente des écritures', async () => {
    failing = 'saisies et enregistrements';
    const ready = prepareToQuit();
    await tick();
    expect(calls).toEqual(['saisies et enregistrements', 'accueil', 'note vocale', 'gels']);
    gates.gel();
    await tick();
    gates.retenue();
    await ready;
    expect(calls.at(-1)).toBe('écritures en vol');
  });
});

describe('attente des gels en échec', () => {
  it('les écritures en vol sont attendues quand même', async () => {
    failing = 'gels';
    const ready = prepareToQuit().catch(() => undefined);
    await tick();
    gates.livre();
    await ready;
    expect(calls.at(-1)).toBe('écritures en vol');
  });
});

describe('branchement', () => {
  it('l’application écoute la sortie (`App.tsx`)', () => {
    expect(appSource).toContain('backend.onBeforeQuit(prepareToQuit)');
  });
});
