import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { EMOJI_BODY, emojiMetrics } from '@/lib/emojiMetrics';
import { PageIcon } from './PageIcon';

vi.mock('@/lib/emojiMetrics', async (original) => ({
  ...(await original<typeof import('@/lib/emojiMetrics')>()),
  emojiMetrics: vi.fn(),
}));

afterEach(() => vi.clearAllMocks());

/** Cadre du dessin dans la case, en pixels, d'après la place que la police lui donne. */
function drawn(metrics: { ink: number; x: number; y: number }, size: number) {
  vi.mocked(emojiMetrics).mockReturnValue(metrics);
  const container = document.createElement('div');
  container.innerHTML = renderToStaticMarkup(<PageIcon kind="document" icon="📘" size={size} />);
  const svg = container.querySelector('svg.page-emoji') as SVGElement;
  const text = svg.querySelector('text')!;
  const box = parseFloat(svg.style.width);
  const scale = box / Number(svg.getAttribute('viewBox')!.split(' ')[2]);
  const at = (name: string) => Number(text.getAttribute(name)) * scale;
  const body = Number(text.getAttribute('font-size')) * scale;
  const result = {
    box,
    text: text.textContent,
    side: metrics.ink * body,
    x: at('x') + metrics.x * body,
    y: at('y') - metrics.y * body,
  };
  expect(text.getAttribute('font-size')).toBe(String(EMOJI_BODY));
  return result;
}

describe('PageIcon, émoji', () => {
  it.each([
    ['macOS', { ink: 1, x: 0, y: 0.375 }],
    ['Windows', { ink: 1.375, x: 0.02, y: 0.52 }],
    ['police basse', { ink: 1.2, x: -0.05, y: 0.2 }],
  ])('dessin centré et de même taille dans sa case : %s', (_name, metrics) => {
    for (const size of [12, 16, 40]) {
      const icon = drawn(metrics, size);
      expect(icon.text).toBe('📘');
      expect(icon.box).toBe(size + 2);
      expect(icon.side).toBeCloseTo(size * 0.8, 5);
      expect(icon.x).toBeCloseTo(icon.box / 2, 5);
      expect(icon.y).toBeCloseTo(icon.box / 2, 5);
    }
  });
});
