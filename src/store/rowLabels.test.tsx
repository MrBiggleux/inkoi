// Libellés des lignes citées (ADR 0021 §5) : une réponse ancienne n'écrase pas la récente, et le
// cache ne garde que les lignes affichées. Relecture de la PR 508, point 6.
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const titles: Record<string, string> = {};
let delays: number[] = [];

vi.mock('@/lib/backend', async (original) => {
  const actual = await original<typeof import('@/lib/backend')>();
  return {
    ...actual,
    backend: {
      ...actual.backend,
      rowLabels: vi.fn(async (rows: { pageId: string; rowId: string }[]) => {
        // Réponse figée à l'envoi, rendue après un délai : deux lecteurs du pool en parallèle.
        const answer = rows.map(({ pageId, rowId }) => {
          const title = titles[`${pageId}/${rowId}`];
          return title === undefined ? null : { title };
        });
        const delay = delays.shift() ?? 0;
        if (delay) await new Promise((done) => setTimeout(done, delay));
        return answer;
      }),
    },
  };
});

import type { PageSummary } from '@/lib/types';
import { resetRowLabels, useRowLabel, useRowLabels } from './rowLabels';
import { useWorkspace } from './workspace';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const base = (updatedAt: string) =>
  ({
    id: 'B',
    kind: 'database',
    title: 'Lectures',
    icon: null,
    parentId: null,
    position: 1,
    updatedAt,
  }) as PageSummary;
const wait = (ms: number) => act(async () => new Promise<void>((done) => setTimeout(done, ms)));

function Chip({ rowId }: { rowId: string }) {
  const label = useRowLabel('B', rowId);
  return <span className="chip">{label === undefined ? '…' : (label?.title ?? '∅')}</span>;
}

let host: HTMLElement;
let root: ReturnType<typeof createRoot>;

beforeEach(() => {
  for (const key of Object.keys(titles)) delete titles[key];
  delays = [];
  resetRowLabels();
  useWorkspace.setState({ pages: [base('jour-1')] });
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

const shown = () => [...host.querySelectorAll('.chip')].map((chip) => chip.textContent);

describe('libellés des lignes citées', () => {
  it('une lecture ancienne qui arrive après la récente ne remet pas l’ancien titre', async () => {
    titles['B/r1'] = 'Sido';
    delays = [80, 0];
    await act(async () => root.render(<Chip rowId="r1" />));
    // La première lecture est en route ; la ligne est renommée, sa base change.
    titles['B/r1'] = 'Sido, renommée';
    await act(async () => useWorkspace.setState({ pages: [base('jour-2')] }));
    await wait(20);
    expect(shown()).toEqual(['Sido, renommée']);
    await wait(120);
    expect(shown()).toEqual(['Sido, renommée']);
  });

  it('ne garde que les lignes affichées', async () => {
    titles['B/r1'] = 'Sido';
    titles['B/r2'] = 'Chéri';
    await act(async () =>
      root.render(
        <>
          <Chip rowId="r1" />
          <Chip rowId="r2" />
        </>,
      ),
    );
    await wait(10);
    expect(shown()).toEqual(['Sido', 'Chéri']);
    await act(async () => root.render(<Chip rowId="r1" />));
    await wait(10);
    expect(Object.keys(useRowLabels.getState().labels)).toEqual(['B/r1']);
    // Réaffichée, la ligne est relue.
    titles['B/r2'] = 'Chéri, relue';
    await act(async () =>
      root.render(
        <>
          <Chip rowId="r1" />
          <Chip rowId="r2" />
        </>,
      ),
    );
    await wait(10);
    expect(shown()).toEqual(['Sido', 'Chéri, relue']);
  });
});
