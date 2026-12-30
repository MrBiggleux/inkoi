import { describe, expect, it } from 'vitest';
import {
  alignRich,
  isPlain,
  lineNumbers,
  matchText,
  mergeRich,
  plainRich,
  readRich,
  richCompartments,
  richLinks,
  richPlain,
  sameRich,
  toggleCheck,
  withoutBold,
  writeRich,
  type RichLine,
} from './richText';

/** « Le *lait* » en court : `*gras*`, `_italique_`, « - » puce, « [x] » case cochée. */
function rich(source: string): RichLine[] {
  return source.split('\n').map((raw) => {
    const [, mark = '', text] = /^(- |\[ \] |\[x\] |# )?(.*)$/.exec(raw)!;
    const runs = [...text.matchAll(/\*([^*]+)\*|_([^_]+)_|([^*_]+)/g)].map(([, b, i, t]) =>
      b ? { text: b, bold: true } : i ? { text: i, italic: true } : { text: t },
    );
    if (mark === '- ') return { runs, list: 'bullet' };
    if (mark === '# ') return { runs, list: 'number' };
    if (mark) return { runs, list: 'check', ...(mark === '[x] ' ? { checked: true } : {}) };
    return { runs };
  });
}

describe('lecture et écriture', () => {
  it('un aller-retour garde les styles, les liens et les champs inconnus', () => {
    const stored = [
      {
        list: 'check',
        checked: true,
        indent: 2,
        runs: [
          { text: 'Lire ' },
          { text: 'la page', bold: true, link: { page: 'p1' }, color: 'teal' },
        ],
      },
      { runs: [{ text: 'site', italic: true, strike: true, link: { url: 'https://a.fr' } }] },
    ];
    const read = readRich(stored, 'Lire la page\nsite');
    expect(writeRich(read)).toEqual(stored);
  });

  it('rien de lisible, ou rien à mettre en forme : pas de texte riche', () => {
    expect(readRich(undefined, 'a')).toBeNull();
    expect(readRich('gras', 'a')).toBeNull();
    expect(readRich([{ runs: [{ text: 'a\nb', bold: true }] }], 'a\nb')).toBeNull();
    expect(readRich([{ runs: [{ text: 3 }] }], 'a')).toBeNull();
    expect(readRich([{ runs: [{ text: 'a' }] }], 'a')).toBeNull();
    expect(writeRich(plainRich('a\n\nb'))).toBeUndefined();
    expect(richPlain(plainRich('a\n\nb'))).toBe('a\n\nb');
  });

  it('ce qui s’écrit se relit pareil, texte vide compris', () => {
    for (const written of [
      rich('- '),
      rich('[x] '),
      rich('- \n- '),
      rich('- a\n\n# *b*'),
      [{ runs: [{ text: 'a', bold: false, link: { page: 'p', rowId: 'r' } }] }],
    ])
      expect(readRich(writeRich(written), richPlain(written))).toEqual(written);
  });

  it('un lien n’ouvre que le web, le courrier ou une page ; un autre reste enregistré', () => {
    const stored = [{ runs: [{ text: 'x', link: { url: 'javascript:alert(1)' } }] }];
    const read = readRich(stored, 'x')!;
    expect(richLinks(read)).toEqual([]);
    expect(writeRich(read)).toEqual(stored);
  });
});

describe('texte changé par une version d’avant', () => {
  const aligned = (from: string, text: string) => alignRich(rich(from), text);

  it('un mot tapé, retiré ou déplacé n’efface que son propre style', () => {
    expect(aligned('Le *lait* frais', 'Le lait très frais')).toEqual(rich('Le *lait* très frais'));
    expect(aligned('Le *lait* frais', 'Le frais')).toEqual(rich('Le frais'));
  });

  it('plusieurs changements à la fois : ce qui est entre eux garde son style', () => {
    expect(aligned('un *deux* trois _quatre_ cinq', 'UN deux 3 quatre CINQ')).toEqual(
      rich('UN *deux* 3 _quatre_ CINQ'),
    );
  });

  it('un mot retouché garde le style de ses lettres, au milieu comme au bord', () => {
    expect(aligned('a *lait* b', 'a laait b')).toEqual(rich('a *laait* b'));
    expect(aligned('x *lait* y *pain* z', 'xx laits y pain zz')).toEqual(
      rich('xx *lait*s y *pain* zz'),
    );
  });

  it('listes : une ligne ajoutée, retirée, vidée ou réécrite', () => {
    expect(aligned('- a\n- b', 'a\nneuf\nb')).toEqual(rich('- a\n- neuf\n- b'));
    expect(aligned('[ ] a\n[x] b', 'a\nneuf\nb')).toEqual(rich('[ ] a\n[ ] neuf\n[x] b'));
    expect(aligned('- a\n- b\nfin', 'a\nfin')).toEqual(rich('- a\nfin'));
    expect(aligned('x\n[x] a\ny', 'x\n\ny')).toEqual(rich('x\n[x] \ny'));
    expect(aligned('x\n- Lait\ny', 'x\nBeurre\ny')).toEqual(rich('x\n- Beurre\ny'));
    expect(aligned('- a', 'titre\na')).toEqual(rich('titre\n- a'));
  });

  it('un texte tout autre, ou énorme : sans style, jamais une erreur', () => {
    expect(isPlain(aligned('*a* b', 'tout autre chose'))).toBe(true);
    const words = (seed: string) => Array.from({ length: 2000 }, (_, i) => seed + i).join(' ');
    const long = aligned(`*début* ${words('a')} *fin*`, `début ${words('b')} fin`);
    expect(long[0].runs.map((run) => !!run.bold)).toEqual([true, false, true]);
  });

  it('chaque caractère gardé l’est une fois, dans l’ordre', () => {
    const letters = 'ab c\nd';
    let seed = 7;
    const next = (n: number) => (seed = (seed * 16807) % 2147483647) % n;
    const word = () => Array.from({ length: next(14) }, () => letters[next(6)]).join('');
    for (let n = 0; n < 400; n++) {
      const [from, to] = [word(), word()];
      const map = matchText(from, to);
      let last = -1;
      map.forEach((at, i) => {
        if (at < 0) return;
        expect(from[at]).toBe(to[i]);
        expect(at).toBeGreaterThan(last);
        last = at;
      });
      expect(richPlain(alignRich(plainRich(from), to))).toBe(to);
    }
  });
});

describe('fusion de deux mises en forme', () => {
  it('chacun son mot : les deux styles sont gardés', () => {
    const base = plainRich('un deux trois');
    expect(
      mergeRich(base, rich('*un* deux trois'), rich('un deux _trois_'), 'un deux trois'),
    ).toEqual(rich('*un* deux _trois_'));
  });

  it('un style retiré ici ne revient pas, et le texte tapé ailleurs vient avec le sien', () => {
    expect(
      mergeRich(rich('*un* deux'), rich('un deux'), rich('*un* deux *trois*'), 'un deux trois'),
    ).toEqual(rich('un deux *trois*'));
  });

  it('listes : une case cochée ailleurs l’est ici', () => {
    expect(
      mergeRich(rich('[ ] a\n[ ] b'), rich('[ ] aa\n[ ] b'), rich('[ ] a\n[x] b'), 'aa\nb'),
    ).toEqual(rich('[ ] aa\n[x] b'));
  });
});

describe('petites opérations', () => {
  it('numéros : chaque suite de lignes numérotées repart de 1', () => {
    expect(lineNumbers(rich('# a\n# b\nx\n# c'))).toEqual([1, 2, null, 1]);
  });
  it('compartiments, gras retiré, case cochée', () => {
    expect(richCompartments(rich('*A*\n--\n- b')).map(richPlain)).toEqual(['A', 'b']);
    expect(withoutBold(rich('un *deux* _trois_'))).toEqual(rich('un deux _trois_'));
    const checked = toggleCheck(rich('[ ] a\nb'), 0);
    expect(checked).toEqual(rich('[x] a\nb'));
    expect(sameRich(toggleCheck(checked, 0), rich('[ ] a\nb'))).toBe(true);
    expect(toggleCheck(checked, 1)).toEqual(checked);
  });
  it('liens : chacun une fois, son texte entier même en deux morceaux', () => {
    const link = { page: 'p' };
    expect(
      richLinks([
        { runs: [{ text: 'le ', link }, { text: 'plan', bold: true, link }, { text: '.' }] },
        { runs: [{ text: 'encore', link }] },
      ]),
    ).toEqual([{ link, text: 'le plan' }]);
  });
});
