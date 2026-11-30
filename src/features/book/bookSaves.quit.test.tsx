// Avant de quitter, les réglages d'un livre en attente sont écrits et **attendus** : `patchBook`
// relit le livre avant d'écrire, l'écriture part donc après une lecture ; l'enregistrement retardé
// rend sa promesse pour que `startPendingSaves` (appelé par `prepareToQuit`) l'attende.
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const log: string[] = [];
const later = <T,>(label: string, ms: number, value?: T) =>
  new Promise<T>((resolve) =>
    setTimeout(() => {
      log.push(label);
      resolve(value as T);
    }, ms),
  );
vi.mock('@/lib/backend', () => ({
  backend: {
    // Lecture lente, puis écriture lente : rien ne laisse deviner l'écriture à venir.
    getPage: () => later('lecture', 10, { content: { title: 'Livre' } }),
    writingStats: () => new Promise(() => {}),
  },
}));
vi.mock('@/store/workspace', () => ({
  useWorkspace: {
    getState: () => ({
      update: (_id: string, patch: { content: Record<string, unknown> }) =>
        later(`écriture ${JSON.stringify(patch.content)}`, 10),
    }),
  },
}));
vi.mock('@/features/writing/useWritingStats', () => ({ useWritingStats: () => null }));

const { startPendingSaves } = await import('@/lib/hooks');
const { BookLayout } = await import('./BookLayout');
const { WritingPanel } = await import('@/features/writing/WritingPanel');

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let host: HTMLElement;
let root: Root;
beforeEach(() => {
  log.length = 0;
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

/** Saisie dans un champ contrôlé par React (le setter natif, puis l'évènement `input`). */
function type(input: HTMLInputElement, value: string) {
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
  act(() => {
    setter.call(input, value);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
}

describe('réglages d’un livre en attente avant de quitter', () => {
  it('mise en page (`BookLayout`) : la lecture puis l’écriture sont attendues', async () => {
    act(() => root.render(<BookLayout pageId="livre" content={{} as never} spread={false} />));
    type(host.querySelector<HTMLInputElement>('.book-field input')!, 'Ada');
    expect(log).toEqual([]);
    await startPendingSaves().started;
    log.push('prêt à quitter');
    expect(log).toEqual(['lecture', expect.stringContaining('écriture'), 'prêt à quitter']);
    expect(log[1]).toContain('"author":"Ada"');
  });

  it('objectifs d’écriture (`WritingPanel`) : la lecture puis l’écriture sont attendues', async () => {
    act(() => root.render(<WritingPanel bookId="livre" content={{} as never} totalWords={0} />));
    type(host.querySelector<HTMLInputElement>('.writing-goal input')!, '5000');
    expect(log).toEqual([]);
    await startPendingSaves().started;
    log.push('prêt à quitter');
    expect(log).toEqual(['lecture', expect.stringContaining('écriture'), 'prêt à quitter']);
    expect(log[1]).toContain('"goalWords":5000');
  });
});
