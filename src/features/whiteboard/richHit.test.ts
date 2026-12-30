import { afterEach, describe, expect, it, vi } from 'vitest';
import { richHit } from './richHit';

/** jsdom ne met rien en page : les éléments sous le point et leurs boîtes sont donnés. */
function board(under: string[], boxes: Record<string, [number, number]> = {}) {
  document.body.innerHTML = `<div id="host"><div class="wb-objects">
    <div class="wb-object" data-id="a"><span class="wb-line"><span class="wb-check" data-line="0"></span>x</span>
      <span class="wb-line"><span class="wb-check" data-line="1"></span>y</span>
      <span class="wb-link" data-link='{"page":"p"}'><b>lien</b></span></div>
    <div class="wb-object" data-id="b"></div></div><canvas></canvas></div>`;
  const all = (selector: string) => document.querySelector<HTMLElement>(selector)!;
  document.elementsFromPoint = vi.fn(() => {
    // Le navigateur ne répond que si les objets reçoivent le pointeur.
    expect(all('.wb-objects').style.pointerEvents).toBe('auto');
    return under.map(all);
  });
  for (const [selector, [left, top]] of Object.entries(boxes))
    all(selector).getBoundingClientRect = () => new DOMRect(left, top, 10, 10);
  return all('#host');
}

describe('ce que touche un point', () => {
  afterEach(() => {
    delete (document as Partial<Document>).elementsFromPoint;
    document.body.innerHTML = '';
  });

  it('un lien, une case, ou l’objet seul ; les objets ne reçoivent plus le pointeur après', () => {
    expect(richHit(board(['canvas', '.wb-link b']), 0, 0)).toEqual({
      id: 'a',
      link: { page: 'p' },
    });
    const host = board(['canvas', '[data-line="1"]']);
    expect(richHit(host, 0, 0)).toEqual({ id: 'a', line: 1 });
    expect(host.querySelector<HTMLElement>('.wb-objects')!.style.pointerEvents).toBe('');
    expect(richHit(board(['[data-id="a"]']), 0, 0)).toEqual({ id: 'a' });
    expect(richHit(board(['canvas']), 0, 0)).toBeNull();
  });

  it('ce qu’un autre objet recouvre ne compte pas', () => {
    expect(richHit(board(['[data-id="b"]', '[data-line="1"]']), 0, 0)).toEqual({ id: 'b' });
  });

  it('au doigt : la case la plus proche, à 22 px au plus', () => {
    const boxes: Record<string, [number, number]> = {
      '[data-line="0"]': [0, 0],
      '[data-line="1"]': [0, 20],
    };
    const at = (x: number, y: number, touch = true) =>
      richHit(board(['[data-id="a"]'], boxes), x, y, touch);
    expect(at(20, 10)).toEqual({ id: 'a', line: 0 });
    expect(at(20, 18)).toEqual({ id: 'a', line: 1 });
    expect(at(28, 25)).toEqual({ id: 'a' });
    expect(at(20, 10, false)).toEqual({ id: 'a' });
  });
});
