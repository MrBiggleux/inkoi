/**
 * Assainissement d'un SVG importé (#91) : seule une liste blanche d'éléments et d'attributs de
 * dessin passe ; tout le reste (scripts, gestionnaires `on*`, `foreignObject`, styles,
 * animations, liens vers l'extérieur ou `javascript:`) est retiré. Défense en profondeur : le
 * SVG est ensuite affiché par `<img>`, où aucun script ne s'exécute de toute façon.
 */

const ELEMENTS = new Set([
  'svg',
  'g',
  'path',
  'circle',
  'ellipse',
  'rect',
  'line',
  'polyline',
  'polygon',
  'defs',
  'lineargradient',
  'radialgradient',
  'stop',
  'clippath',
  'mask',
  'pattern',
  'symbol',
  'use',
  'text',
  'tspan',
  'title',
  'desc',
]);

const ATTRIBUTES = new Set([
  'viewbox',
  'width',
  'height',
  'x',
  'y',
  'x1',
  'x2',
  'y1',
  'y2',
  'cx',
  'cy',
  'r',
  'rx',
  'ry',
  'fx',
  'fy',
  'd',
  'points',
  'transform',
  'fill',
  'fill-opacity',
  'fill-rule',
  'stroke',
  'stroke-width',
  'stroke-opacity',
  'stroke-linecap',
  'stroke-linejoin',
  'stroke-dasharray',
  'stroke-dashoffset',
  'stroke-miterlimit',
  'opacity',
  'offset',
  'stop-color',
  'stop-opacity',
  'gradientunits',
  'gradienttransform',
  'spreadmethod',
  'patternunits',
  'patterncontentunits',
  'patterntransform',
  'clip-path',
  'clip-rule',
  'mask',
  'maskunits',
  'maskcontentunits',
  'clippathunits',
  'preserveaspectratio',
  'id',
  'font-family',
  'font-size',
  'font-weight',
  'font-style',
  'text-anchor',
  'dominant-baseline',
  'letter-spacing',
  'xmlns',
  'version',
  'href',
  'xlink:href',
]);

/** Valeur qui mène hors du fichier ou exécute du code. */
const UNSAFE_VALUE = /(javascript|vbscript|data)\s*:|url\s*\(\s*['"]?\s*(?!#)/i;

/** Taille maximale d'un SVG importé (octets). */
export const MAX_SVG_BYTES = 512 * 1024;

export class UnsafeSvgError extends Error {}

/**
 * SVG nettoyé, prêt à être enregistré ; lève `UnsafeSvgError` si le fichier n'est pas un SVG
 * lisible ou s'il est trop gros.
 */
export function sanitizeSvg(source: string): string {
  if (source.length > MAX_SVG_BYTES) throw new UnsafeSvgError('tooLarge');
  const doc = new DOMParser().parseFromString(source, 'image/svg+xml');
  const root = doc.documentElement;
  if (doc.getElementsByTagName('parsererror').length || root.localName.toLowerCase() !== 'svg')
    throw new UnsafeSvgError('notSvg');

  const clean = (el: Element) => {
    for (const child of [...el.children]) {
      if (!ELEMENTS.has(child.localName.toLowerCase())) {
        child.remove();
        continue;
      }
      clean(child);
    }
    for (const attr of [...el.attributes]) {
      const name = attr.name.toLowerCase();
      const allowed = ATTRIBUTES.has(name) || name.startsWith('xmlns:');
      const local = name === 'href' || name === 'xlink:href';
      if (
        !allowed ||
        UNSAFE_VALUE.test(attr.value) ||
        // Un `use` ou un lien ne vise qu'un élément du même fichier.
        (local && !attr.value.trim().startsWith('#'))
      )
        el.removeAttribute(attr.name);
    }
    // Commentaires, instructions de traitement et CDATA : rien à garder.
    for (const node of [...el.childNodes])
      if (node.nodeType !== Node.ELEMENT_NODE && node.nodeType !== Node.TEXT_NODE) node.remove();
  };
  clean(root);
  if (!root.getAttribute('xmlns')) root.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
  return new XMLSerializer().serializeToString(root);
}
