import { describe, expect, it } from 'vitest';
import { MAX_SVG_BYTES, sanitizeSvg, UnsafeSvgError } from './sanitizeSvg';

const svg = (body: string, attrs = '') =>
  `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" viewBox="0 0 10 10" ${attrs}>${body}</svg>`;

/** Aucune trace exécutable dans le SVG nettoyé. */
function expectHarmless(clean: string) {
  expect(clean).not.toMatch(/<script|<foreignObject|<style|<animate|<set|<iframe|<image/i);
  expect(clean).not.toMatch(/\son[a-z]+\s*=/i);
  expect(clean).not.toMatch(/javascript:|vbscript:|data:/i);
  expect(clean).not.toMatch(/href="(?!#)/i);
  // Et le navigateur ne trouve aucun gestionnaire après lecture.
  const doc = new DOMParser().parseFromString(clean, 'image/svg+xml');
  for (const el of doc.querySelectorAll('*')) {
    for (const attr of el.attributes) expect(attr.name.toLowerCase().startsWith('on')).toBe(false);
  }
}

describe('SVG importé (#91) : aucun script ne peut s’exécuter', () => {
  it('garde le dessin', () => {
    const clean = sanitizeSvg(
      svg(
        '<g transform="rotate(5)"><path d="M0 0L10 10" stroke="red" fill="none"/><circle cx="5" cy="5" r="2"/></g>',
      ),
    );
    expect(clean).toContain('<path d="M0 0L10 10" stroke="red" fill="none"');
    expect(clean).toContain('<circle cx="5" cy="5" r="2"');
    expect(clean).toContain('viewBox="0 0 10 10"');
  });

  it.each([
    ['élément script', svg('<script>alert(1)</script><rect width="5" height="5"/>')],
    ['script en CDATA', svg('<script><![CDATA[alert(1)]]></script>')],
    ['gestionnaire sur la racine', svg('<rect width="5" height="5"/>', 'onload="alert(1)"')],
    [
      'gestionnaires sur un élément',
      svg('<rect width="5" height="5" onclick="alert(1)" OnMouseOver="x()"/>'),
    ],
    [
      'foreignObject et HTML',
      svg(
        '<foreignObject><body xmlns="http://www.w3.org/1999/xhtml"><img src="x" onerror="alert(1)"/></body></foreignObject>',
      ),
    ],
    ['lien javascript', svg('<a href="javascript:alert(1)"><rect width="5" height="5"/></a>')],
    [
      'use vers un fichier extérieur',
      svg(
        '<use href="https://exemple.org/x.svg#a"/><use xlink:href="data:image/svg+xml;base64,PHN2Zz4="/>',
      ),
    ],
    [
      'animation qui réécrit un lien',
      svg(
        '<a><set attributeName="href" to="javascript:alert(1)"/><animate attributeName="href" values="javascript:alert(1)"/></a>',
      ),
    ],
    [
      'style avec import',
      svg(
        '<style>@import url(https://exemple.org/x.css);</style><rect style="fill:url(javascript:x)" width="1" height="1"/>',
      ),
    ],
    ['image extérieure', svg('<image href="https://exemple.org/pixel.png" width="1" height="1"/>')],
    [
      'remplissage vers une adresse',
      svg('<rect fill="url(https://exemple.org/x.svg#p)" width="1" height="1"/>'),
    ],
    ['iframe', svg('<iframe src="https://exemple.org"/>')],
  ])('%s', (_, source) => {
    expectHarmless(sanitizeSvg(source));
  });

  it('garde les références internes (dégradés, use local)', () => {
    const clean = sanitizeSvg(
      svg(
        '<defs><linearGradient id="g"><stop offset="0" stop-color="red"/></linearGradient></defs><rect fill="url(#g)" width="5" height="5"/><use href="#g"/>',
      ),
    );
    expect(clean).toContain('fill="url(#g)"');
    expect(clean).toContain('href="#g"');
  });

  it('refuse ce qui n’est pas un SVG, ou un fichier trop gros', () => {
    expect(() => sanitizeSvg('<html><script>alert(1)</script></html>')).toThrow(UnsafeSvgError);
    expect(() => sanitizeSvg('pas du XML')).toThrow(UnsafeSvgError);
    expect(() => sanitizeSvg(svg('x'.repeat(MAX_SVG_BYTES)))).toThrow(UnsafeSvgError);
  });
});
