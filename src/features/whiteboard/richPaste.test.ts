import { describe, expect, it } from 'vitest';
import { linesOfHtml } from './richPaste';

const read = (html: string, exact = false) => {
  const host = document.createElement('div');
  host.innerHTML = html;
  return linesOfHtml(host, exact);
};

describe('HTML collé dans un texte', () => {
  it('d’une page : paragraphes, listes, cases et liens ; rien d’un lien dangereux', () => {
    expect(
      read(
        `<p>Un <strong>mot</strong></p>
         <ul><li>puce</li><li><p>para</p><p>suite</p></li></ul>
         <ol><li>un<ul><li>dedans</li></ul></li></ol>
         <ul><li><input type="checkbox" checked> <p>fait</p></li><li><label><input type="checkbox"> à faire</label></li></ul>
         <p><a href="https://a.fr">site</a> <a href="javascript:x()">non</a></p>`,
      ),
    ).toEqual([
      { runs: [{ text: 'Un ' }, { text: 'mot', bold: true }] },
      { list: 'bullet', runs: [{ text: 'puce' }] },
      { list: 'bullet', runs: [{ text: 'para' }] },
      { runs: [{ text: 'suite' }] },
      { list: 'number', runs: [{ text: 'un' }] },
      { list: 'bullet', runs: [{ text: 'dedans' }] },
      { list: 'check', checked: true, runs: [{ text: 'fait' }] },
      { list: 'check', runs: [{ text: 'à faire' }] },
      { runs: [{ text: 'site', link: { url: 'https://a.fr' } }, { text: ' ' }, { text: 'non' }] },
    ]);
  });

  it('de Google Docs : son enveloppe en gras « normal » ne met rien en gras', () => {
    expect(
      read(
        '<b style="font-weight:normal"><p><span style="font-weight:400">un </span>' +
          '<span style="font-weight:700;font-style:italic">deux</span>' +
          '<span style="text-decoration:line-through"> trois</span></p></b>',
      ),
    ).toEqual([
      {
        runs: [
          { text: 'un ' },
          { text: 'deux', bold: true, italic: true },
          { text: ' trois', strike: true },
        ],
      },
    ]);
  });

  it('d’un document Inkoi : une page citée devient un lien vers elle', () => {
    expect(read('<p>Voir <span data-page-mention="p1">Plan</span></p>', true)).toEqual([
      { runs: [{ text: 'Voir ' }, { text: 'Plan', link: { page: 'p1' } }] },
    ]);
  });

  it('lignes vides, retours à la ligne et espaces', () => {
    expect(read('<p>a<br>b<br></p><p></p>\n  <p>  c   d </p>')).toEqual([
      { runs: [{ text: 'a' }] },
      { runs: [{ text: 'b' }] },
      { runs: [] },
      { runs: [{ text: 'c d' }] },
    ]);
    expect(read('<div class="wb-line">a  b </div><div class="wb-line"></div>', true)).toEqual([
      { runs: [{ text: 'a  b ' }] },
      { runs: [] },
    ]);
  });

  it('un genre de liste venu d’ailleurs n’entre pas dans le tableau', () => {
    expect(
      read(
        '<p data-list="ordered">a</p><div class="wb-line" data-list="unchecked">b</div>' +
          '<div class="wb-line" data-list="check" data-checked="true">c</div>',
        true,
      ),
    ).toEqual([
      { runs: [{ text: 'a' }] },
      { runs: [{ text: 'b' }] },
      { list: 'check', checked: true, runs: [{ text: 'c' }] },
    ]);
  });
});
