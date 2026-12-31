import { describe, expect, it } from 'vitest';
import { highlightHtml, toHtml } from './highlight';

describe('highlightHtml', () => {
  it('colore un langage connu avec des classes hljs', () => {
    expect(highlightHtml('const a = 1;', 'ts')).toBe(
      '<span class="hljs-keyword">const</span> a = <span class="hljs-number">1</span>;',
    );
  });

  it('échappe le code, guillemets laissés tels quels dans le texte', () => {
    expect(highlightHtml('<b a="1">&</b>', 'text')).toBe('&lt;b a="1"&gt;&amp;&lt;/b&gt;');
  });
});

describe('toHtml', () => {
  it('un guillemet dans une classe ne referme pas l’attribut', () => {
    const html = toHtml({
      type: 'element',
      tagName: 'span',
      properties: { className: ['hljs-x" onmouseover="alert(1)', 'a<b'] },
      children: [{ type: 'text', value: 'x' }],
    });
    expect(html).toBe('<span class="hljs-x&quot; onmouseover=&quot;alert(1) a&lt;b">x</span>');
    // Un seul attribut, quoi que contienne la classe.
    const span = new DOMParser().parseFromString(html, 'text/html').querySelector('span');
    expect(span?.getAttributeNames()).toEqual(['class']);
  });
});
