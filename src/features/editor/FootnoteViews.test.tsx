// Texte d'une note de bas de page en lecture (liste sous le document) : marques de caractère.
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { FootnoteInline } from './FootnoteViews';

describe('texte d’une note de bas de page', () => {
  it('exposant, indice et les autres marques', () => {
    const html = renderToStaticMarkup(
      <FootnoteInline
        content={[
          { type: 'text', text: 'E = mc' },
          { type: 'text', text: '2', marks: [{ type: 'superscript' }] },
          { type: 'text', text: ', H' },
          { type: 'text', text: '2', marks: [{ type: 'subscript' }] },
          { type: 'text', text: 'O ' },
          { type: 'text', text: 'barré', marks: [{ type: 'strike' }] },
        ]}
      />,
    );
    expect(html).toContain('<sup>2</sup>');
    expect(html).toContain('<sub>2</sub>');
    expect(html).toContain('<s>barré</s>');
  });
});
