// Non-régression (#702) : le mode tableau d'un diagramme (ADR 0023 § 5) appelle la même
// reconnaissance de formes que les carnets. Il gagne donc le triangle et le losange à la tenue
// immobile, et rien d'autre ne change : un tracé levé sans attendre, ou qui ne ressemble à rien,
// reste celui de la main. « Redresser » n'y est pas proposé (ce lot ne touche pas à ce mode).
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { recognizeShape, straighten } from '@/features/ink/shapes';
import {
  diamond,
  drawn,
  FREE,
  looped,
  placed,
  polygon,
  TRIANGLES,
} from '@/features/ink/test-fixtures/shapes';
import type { InkPoint, InkStroke } from '@/lib/types';
import { DiagramCanvas } from './DiagramEditor';
import type { DiagramContent } from './model';
import { emptyDiagram } from './ops';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
globalThis.ResizeObserver ??= class {
  observe() {}
  unobserve() {}
  disconnect() {}
} as unknown as typeof ResizeObserver;
HTMLElement.prototype.setPointerCapture ??= () => {};
HTMLElement.prototype.releasePointerCapture ??= () => {};
HTMLElement.prototype.hasPointerCapture ??= () => false;
Element.prototype.scrollIntoView ??= () => {};

/** Durée de la tenue immobile (`HOLD_MS` vaut 550 ms). */
const HOLD = 620;
const whole = (points: InkPoint[]): [number, number][] =>
  points.map((p) => [Math.round(p.x), Math.round(p.y)]);
const TRIANGLE = whole(looped(polygon(placed(TRIANGLES.quelconque, 0.4, 1.5, [300, 300]))));
const DIAMOND = whole(looped(polygon(placed(diamond(90, 60), 0, 1, [300, 300])), { seed: 3 }));
const ZIGZAG = whole(drawn(placed(FREE.zigzag, 0, 1, [300, 300])));

const settle = (ms = 0) => act(async () => new Promise((resolve) => setTimeout(resolve, ms)));

let host: HTMLDivElement;
let root: Root;
let saves: DiagramContent[];

beforeEach(async () => {
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(
    new Proxy({}, { get: () => () => {} }) as unknown as CanvasRenderingContext2D,
  );
  vi.stubGlobal('Path2D', class {});
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
  saves = [];
  await act(async () =>
    root.render(<DiagramCanvas initial={emptyDiagram('board')} onSave={(d) => saves.push(d)} />),
  );
  await settle();
  // Le stylo, par sa lettre.
  act(
    () =>
      void host
        .querySelector('.dg-canvas')!
        .dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, cancelable: true, key: 'p' })),
  );
});

afterEach(async () => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  act(() => root.unmount());
  host.remove();
  await settle();
});

function pointer(type: string, [x, y]: [number, number]) {
  act(
    () =>
      void host.querySelector('.dg-ink-live')!.dispatchEvent(
        new PointerEvent(type, {
          bubbles: true,
          clientX: x,
          clientY: y,
          pointerId: 1,
          pointerType: 'mouse',
          button: 0,
          buttons: type === 'pointerup' ? 0 : 1,
        }),
      ),
  );
}
/** Trace `points` ; `hold` : le pointeur reste posé, immobile, avant d'être levé. */
async function draw(points: [number, number][], hold = 0): Promise<InkStroke> {
  pointer('pointerdown', points[0]);
  for (const p of points.slice(1)) pointer('pointermove', p);
  if (hold) await settle(hold);
  pointer('pointerup', points.at(-1)!);
  await settle();
  return saves.at(-1)!.ink.at(-1) as InkStroke;
}

describe('mode tableau d’un diagramme : la tenue immobile (#702)', () => {
  it.each([
    ['triangle', TRIANGLE],
    ['diamond', DIAMOND],
  ] as const)('un %s tenu immobile est posé net', async (kind, points) => {
    const stroke = await draw([...points], HOLD);
    expect(recognizeShape(stroke.points)!.kind).toBe(kind);
    // Déjà net : il n'y a plus rien à redresser.
    expect(straighten(stroke.points)).toBeNull();
  });

  it('levé sans attendre, le triangle reste le tracé de la main', async () => {
    const stroke = await draw(TRIANGLE);
    expect(stroke.points).toHaveLength(TRIANGLE.length);
    expect(straighten(stroke.points)).not.toBeNull();
  });

  it('un zigzag tenu immobile reste un zigzag', async () => {
    const stroke = await draw(ZIGZAG, HOLD);
    expect(stroke.points).toHaveLength(ZIGZAG.length);
  });

  it('la barre de la sélection ne propose pas « Redresser »', async () => {
    await draw(TRIANGLE);
    expect(host.querySelector('button[aria-label^="Redresser"]')).toBeNull();
  });
});
