import { vi } from 'vitest';
import { lightWhiteboard, whiteboardRegions, writeWhiteboard } from '@/lib/backend/demoWhiteboard';
import type { RegionKey, WhiteboardWrite, WhiteboardWritten } from '@/lib/types';
import type { BoardBackend } from '../session';

/*
 * Outils communs aux essais du tableau blanc : un cœur imité par le moteur de démonstration
 * (`demoWhiteboard.ts`, tenu d'accord avec le cœur par `whiteboard_rules.json`), des images
 * (`requestAnimationFrame`) que l'essai fait avancer lui-même, et des évènements de pointeur.
 */

export const stroke = (id: string, x: number, y: number, z?: string, length = 40) => ({
  id,
  type: 'stroke',
  ...(z ? { z } : {}),
  tool: 'pen',
  color: 'currentColor',
  size: 4,
  points: [
    { x, y, p: 0.5 },
    { x: x + length / 2, y: y + 5, p: 0.5 },
    { x: x + length, y: y + 10, p: 0.5 },
  ],
});
export const note = {
  id: 'n1',
  type: 'note',
  z: 'a1',
  x: 100,
  y: 100,
  width: 200,
  height: 200,
  // i18n-ignore : contenu d'essai.
  text: 'Idée',
};
export const frame = {
  id: 'c1',
  type: 'frame',
  z: 'a0',
  x: -40,
  y: -40,
  width: 900,
  height: 600,
  title: 'Plan',
};
/** Un objet d'une version plus récente, avec un champ que cette version ne connaît pas. */
export const sticker = {
  id: 'x1',
  type: 'sticker',
  z: 'a2',
  x: 300,
  y: 300,
  width: 80,
  height: 80,
  glue: 7,
};

/** Un cœur en mémoire : lit par régions et écrit comme `whiteboards_write`. */
export function core(items: unknown[], background = 'dots') {
  let content: unknown = { schema: 1, background, items };
  const reads: RegionKey[][] = [];
  const writes: Partial<WhiteboardWrite>[] = [];
  /** Refus de la prochaine écriture, et réponse retouchée (identifiant renommé). */
  const next: { error?: unknown; patch?: (written: WhiteboardWritten) => WhiteboardWritten } = {};
  const backend: BoardBackend = {
    async getPage() {
      return { content: lightWhiteboard(content) };
    },
    async getWhiteboardRegions(_id, keys) {
      reads.push(keys);
      return whiteboardRegions(content, keys);
    },
    async writeWhiteboard(id, write) {
      writes.push(structuredClone(write));
      if (next.error) {
        const error = next.error;
        next.error = undefined;
        throw error;
      }
      const done = writeWhiteboard(
        content,
        { items: [], removed: [], places: [], background: null, ...write },
        id,
        1,
        'avant',
      );
      content = done.content;
      const written = next.patch ? next.patch(done.written) : done.written;
      next.patch = undefined;
      return written;
    },
  };
  return {
    backend,
    reads,
    writes,
    next,
    light: () => lightWhiteboard(content),
    all: () => (content as { items: { id: string; type: string }[] }).items,
    set: (items: unknown[]) => (content = { schema: 1, background, items }),
  };
}

export const tick = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

/** Images tenues par l'essai : `frames.run()` joue celles qui attendent, une génération à la fois. */
export function stubFrames() {
  let queue: FrameRequestCallback[] = [];
  let now = 0;
  vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => queue.push(callback));
  vi.stubGlobal('cancelAnimationFrame', (id: number) => {
    queue[id - 1] = () => undefined;
  });
  return {
    /** Joue les images en attente ; `count` générations (une image en demande souvent une autre). */
    run(count = 1) {
      for (let i = 0; i < count; i++) {
        const due = queue;
        queue = [];
        now += 16;
        for (const callback of due) callback(now);
      }
    },
    get waiting() {
      return queue.length;
    },
  };
}

/** Canevas, `Path2D` et observateurs que jsdom n'a pas. Rend les appels de dessin relevés. */
export function stubCanvas() {
  const calls: string[] = [];
  const context = new Proxy(
    {},
    {
      get: (_target, name: string) =>
        name === 'canvas'
          ? undefined
          : (...args: unknown[]) => {
              calls.push(name);
              return args.length ? undefined : undefined;
            },
      set: () => true,
    },
  );
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(context as never);
  vi.stubGlobal('Path2D', class {});
  const Observer = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
  vi.stubGlobal('ResizeObserver', Observer);
  vi.stubGlobal('IntersectionObserver', Observer);
  return calls;
}

/** Donne une taille à un élément : jsdom ne fait pas de mise en page. */
export function sized<T extends HTMLElement>(element: T, width: number, height: number): T {
  Object.defineProperty(element, 'clientWidth', { value: width, configurable: true });
  Object.defineProperty(element, 'clientHeight', { value: height, configurable: true });
  element.getBoundingClientRect = () =>
    ({ left: 0, top: 0, right: width, bottom: height, width, height, x: 0, y: 0 }) as DOMRect;
  return element;
}

let stamp = 0;
/** Un évènement de pointeur tel que le moteur le lit. */
export function pointer(
  x: number,
  y: number,
  init: {
    id?: number;
    type?: 'mouse' | 'pen' | 'touch';
    button?: number;
    buttons?: number;
    pressure?: number;
  } = {},
): PointerEvent {
  return {
    clientX: x,
    clientY: y,
    pointerId: init.id ?? 1,
    pointerType: init.type ?? 'mouse',
    button: init.button ?? 0,
    buttons: init.buttons ?? 1,
    pressure: init.pressure ?? 0.5,
    timeStamp: ++stamp,
    preventDefault: () => undefined,
  } as unknown as PointerEvent;
}
