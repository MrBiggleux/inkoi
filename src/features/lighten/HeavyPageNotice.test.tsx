// Avertissement de poids (ADR 0020 §5) : affiché seulement quand le cœur dit la page lourde et
// allégeable, avec l'action.
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/lib/backend', async (original) => {
  const actual = await original<typeof import('@/lib/backend')>();
  return {
    ...actual,
    backend: {
      ...actual.backend,
      pageWeight: vi.fn(),
      lightenPage: vi.fn(),
      lightenPlan: vi.fn(async (ids?: string[] | null) => ({
        pages: ids ?? [],
        bytes: 0,
        budgetLeft: 1_000_000_000,
      })),
    },
  };
});

import { answer, useConfirmations } from '@/bestiaire/confirm';
import { backend } from '@/lib/backend';
import { useToasts } from '@/store/toasts';
import { useWorkspace } from '@/store/workspace';
import { HeavyPageNotice } from './HeavyPageNotice';
import { useLighten } from './lighten';

// React exige ce drapeau pour `act` hors d'une bibliothèque de test.
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const weight = vi.mocked(backend.pageWeight);
const convert = vi.mocked(backend.lightenPage);
let host: HTMLDivElement;
let unmount: () => void;

async function show() {
  host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  unmount = () => act(() => root.unmount());
  await act(async () => root.render(<HeavyPageNotice pageId="p" />));
}

beforeEach(() => {
  weight.mockReset();
  convert.mockReset();
  useToasts.setState({ toasts: [] });
  useLighten.setState({ run: null, report: null });
  useConfirmations.setState({ pending: null, shown: null });
  vi.spyOn(useWorkspace.getState(), 'refresh').mockResolvedValue();
});
afterEach(() => {
  unmount();
  host.remove();
  vi.restoreAllMocks();
});

describe('avis de page lourde', () => {
  it('dit le poids de la page et propose de l’alléger', async () => {
    weight.mockResolvedValue({ bytes: 23_383_244, heavy: true, lightenable: true });
    convert.mockResolvedValue({
      id: 'p',
      title: 'Voyage',
      images: 27,
      files: 26,
      kept: ['Cassée'],
      metadataKept: [],
      before: 23_383_000,
      after: 9_400,
      evicted: 0,
      skipped: null,
    });
    await show();
    expect(host.textContent).toContain('Cette page pèse 22 Mo');
    const button = host.querySelector('button');
    expect(button?.textContent).toBe('Alléger cette page');

    await act(async () => button?.click());
    expect(convert).toHaveBeenCalledWith('p');
    const [toast] = useToasts.getState().toasts;
    expect(toast.kind).toBe('success');
    expect(toast.message).toBe(
      '27 images sorties du contenu : 22 Mo → 9,2 Ko. 1 image illisible est restée dans sa page : Voyage : Cassée.',
    );
  });

  it.each([
    ['légère', { bytes: 40_000, heavy: false, lightenable: true }],
    [
      'lourde sans image à sortir (entrée du journal)',
      { bytes: 9e6, heavy: true, lightenable: false },
    ],
  ])('ne dit rien pour une page %s', async (_name, read) => {
    weight.mockResolvedValue(read);
    await show();
    expect(host.textContent).toBe('');
  });

  it('ne se répète pas quand rien n’a pu sortir de la page', async () => {
    weight.mockResolvedValue({ bytes: 3e6, heavy: true, lightenable: true });
    convert.mockResolvedValue({
      id: 'p',
      title: 'Restes',
      images: 0,
      files: 0,
      kept: ['Cassée'],
      metadataKept: [],
      before: 3e6,
      after: 3e6,
      evicted: 0,
      skipped: null,
    });
    await show();
    await act(async () => host.querySelector('button')?.click());
    expect(host.textContent).toBe('');
    expect(useToasts.getState().toasts[0]).toMatchObject({ kind: 'info' });
    expect(useToasts.getState().toasts[0].message).toContain('Restes : Cassée');
  });

  it('place qui manque : la question est posée, et un refus rend le focus au bouton sans rien faire', async () => {
    weight.mockResolvedValue({ bytes: 23_383_244, heavy: true, lightenable: true });
    vi.mocked(backend.lightenPlan).mockResolvedValueOnce({
      pages: ['p'],
      bytes: 23_383_244,
      budgetLeft: 1_000_000,
    });
    await show();
    const button = host.querySelector('button');
    button?.focus();
    await act(async () => button?.click());
    const asked = useConfirmations.getState().pending;
    expect(asked?.confirmLabel).toBe('Alléger quand même');
    // Pendant la question, le bouton dit son état mais reste focusable, et ignore un second clic.
    expect(button?.disabled).toBe(false);
    expect(button?.getAttribute('aria-disabled')).toBe('true');
    await act(async () => button?.click());
    expect(useConfirmations.getState().pending).toBe(asked);
    await act(async () => answer(false));
    expect(convert).not.toHaveBeenCalled();
    expect(useToasts.getState().toasts).toEqual([]);
    expect(host.textContent).toContain('Alléger cette page');
    expect(button?.getAttribute('aria-disabled')).toBeNull();
    expect(document.activeElement).toBe(button);
  });
});
