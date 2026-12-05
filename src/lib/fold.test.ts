import { describe, expect, it } from 'vitest';
import {
  findFolded,
  findFoldedWord,
  foldMap,
  foldMapByPiece,
  foldQuery,
  foldsInPlace,
  foldText,
  foldWords,
  isOnlySeparators,
  LETTERS,
  matchesFold,
  SEPARATORS,
} from './fold';
import { bracket as mark, foldSuite } from '@/test/foldSuite';

describe('repli du texte cherché : suite partagée avec le cœur', () => {
  it('lit la suite du cœur', () => {
    expect(foldSuite.letters.length).toBe(115);
    expect(foldSuite.folds.length).toBeGreaterThanOrEqual(29);
    expect(foldSuite.finds.length).toBeGreaterThanOrEqual(42);
    expect(foldSuite.highlights.length).toBeGreaterThanOrEqual(11);
  });

  it('a la table des lettres du cœur', () => {
    for (const { from, to } of foldSuite.letters) expect(foldText(from), from).toBe(to);
    // Chaque lettre de la table d'ici est dans la suite, avec le même repli.
    const shared = new Map(foldSuite.letters.map(({ from, to }) => [from, to]));
    for (const [from, to] of Object.entries(LETTERS)) expect(shared.get(from), from).toBe(to);
    // Aucun repli ne porte une lettre de la table : la replier une fois suffit.
    for (const { to } of foldSuite.letters) expect(foldText(to), to).toBe(to);
  });

  it('a les séparateurs du cœur', () => {
    const own = SEPARATORS.flatMap(([from, to]) =>
      Array.from({ length: to - from + 1 }, (_, i) => from + i),
    ).sort((a, b) => a - b);
    expect(own.map((code) => code.toString(16).toUpperCase().padStart(4, '0'))).toEqual(
      foldSuite.separators,
    );
    for (const code of own) {
      const char = String.fromCodePoint(code);
      expect(foldText(`a${char}b`), foldSuite.separators[own.indexOf(code)]).toBe('a b');
      expect(foldText(`é${char}${char}b`)).toBe('e b');
    }
  });

  it.each(foldSuite.folds)('replie : $name', ({ text, folded }) => {
    expect(foldText(text)).toBe(folded);
    // Replier un repli ne change plus rien.
    expect(foldText(folded)).toBe(folded);
  });

  it.each(foldSuite.finds)('trouve : $name', ({ query, text, found }) => {
    expect(foldText(text).includes(foldText(query))).toBe(found);
    expect(matchesFold(text, query)).toBe(found);
  });

  it.each(foldSuite.highlights)('surligne : $name', ({ query, text, words, part }) => {
    // `part` : la recherche dans la page, qui ne garde que les passages entiers.
    expect(mark(text, findFolded(text, foldQuery(query), Infinity, true))).toBe(part);
    const word = findFoldedWord(text, foldQuery(query));
    expect(mark(text, word ? [word] : [])).toBe(words);
  });
});

describe('repli du texte cherché', () => {
  it('prend le chemin court pour un texte en ASCII, avec le même résultat', () => {
    for (const sample of ["Porte-Monnaie  D'ETE", 'a\tb\r\nc "d" `e`', 'ABC--def', 'simple', '']) {
      // Le même texte, avec une lettre accentuée au bout pour quitter le chemin court.
      expect(`${foldText(sample)}e`).toBe(foldText(`${sample}é`));
    }
  });

  it('replie une saisie sans les espaces des bords', () => {
    expect(foldQuery('  « Cœur »  ')).toBe('coeur');
    expect(foldQuery(' - ')).toBe('');
    expect(matchesFold('Un Cœur vaillant', '"coeur"')).toBe(true);
    expect(matchesFold('Un Cœur vaillant', '')).toBe(true);
  });

  it('coupe une saisie en mots', () => {
    expect(foldWords('  L’Œuvre — « porte-monnaie » !')).toEqual([
      'l',
      'oeuvre',
      'porte',
      'monnaie',
    ]);
    expect(foldWords(' ! ? ')).toEqual([]);
  });

  it('garde la place de chaque lettre repliée dans le texte', () => {
    const map = foldMap('Cœur  —  été');
    expect(map.folded).toBe('coeur ete');
    // « o » et « e » viennent du même « œ » ; l'espace couvre toute la suite de séparateurs ;
    // le « e » couvre sa lettre et son accent.
    expect(map.starts).toEqual([0, 1, 1, 2, 3, 4, 9, 11, 12]);
    expect(map.ends).toEqual([1, 2, 2, 3, 4, 9, 11, 12, 13]);
  });

  it('donne le même repli avec ou sans les places, quel que soit le texte', () => {
    // Textes tirés au hasard (graine fixe) d'un alphabet qui mêle tout ce que la règle traite.
    const alphabet = [
      ...'aZé Éœß-’ «»ǆﬁＡ１ΣςσάΑ़िकָَ̧́̈',
      'ᄒ',
      'ᅡ',
      'ᆫ',
      '한',
      '🎉',
      'é',
      'İ',
      '"',
      "'",
      '\t',
      '.',
      '_',
    ];
    let seed = 520;
    const random = () => {
      seed = (seed * 1103515245 + 12345) % 2147483648;
      return seed / 2147483648;
    };
    for (let n = 0; n < 2000; n++) {
      const length = 1 + Math.floor(random() * 12);
      let text = '';
      for (let i = 0; i < length; i++) text += alphabet[Math.floor(random() * alphabet.length)];
      const map = foldMap(text);
      expect(map.folded, JSON.stringify(text)).toBe(foldText(text));
      // Le chemin court (texte que le repli ne déplace pas) donne les places du chemin long.
      expect(map, JSON.stringify(text)).toEqual(foldMapByPiece(text));
      expect(map.starts.length).toBe(map.folded.length);
      // Les places avancent, sans sortir du texte.
      for (let i = 0; i < map.starts.length; i++) {
        expect(map.starts[i]).toBeLessThan(map.ends[i]);
        expect(map.ends[i]).toBeLessThanOrEqual(text.length);
        if (i > 0) expect(map.starts[i]).toBeGreaterThanOrEqual(map.starts[i - 1]);
      }
    }
  });

  it('prend le chemin court quand le repli garde chaque unité à sa place', () => {
    // Ni accent, ni lettre de la table, ni deux séparateurs de suite : places à l'identique.
    for (const text of [
      'Porte-Monnaie d’ÉTÉ'.normalize('NFC').replace(/É/g, 'E'),
      'a b-c',
      '日本語 ab',
      '🎉 ok',
      'Σίσυφος'.normalize('NFC'),
    ]) {
      expect(foldMap(text), text).toEqual(foldMapByPiece(text));
    }
    // « İ » s'allonge en minuscule, sans rien de la table : le chemin long reprend la main.
    expect(foldMap('aİb')).toEqual(foldMapByPiece('aİb'));
    expect(foldMap('aİb').folded).toBe(foldText('aİb'));
  });

  it('ne prend le chemin court que pour un texte dont chaque unité reste à sa place', () => {
    // Chaque point de code du plan de base : là où le chemin court est pris, le caractère se
    // replie en une unité, seul, doublé ou entre deux lettres, et les places sont celles du
    // chemin long. Autour d'une lettre qui s'allonge, les places restent justes quel que soit le
    // caractère (une majuscule de la table suivie de signes qui deviennent des séparateurs une
    // fois décomposés : même longueur, autres places).
    const wrong: string[] = [];
    const name = (code: number) => `U+${code.toString(16).toUpperCase().padStart(4, '0')}`;
    for (let code = 0; code <= 0xffff; code++) {
      if (code >= 0xd800 && code <= 0xdfff) continue;
      const c = String.fromCharCode(code);
      if (foldsInPlace(c)) {
        if (foldText(c).length !== 1) wrong.push(`${name(code)} seul`);
        for (const text of [`a${c}b`, `${c}${c}`, `é${c} ${c}`, `${c}a${c}`]) {
          if (!foldsInPlace(text)) continue;
          const [short, long] = [foldMap(text), foldMapByPiece(text)];
          if (short.folded !== long.folded || short.starts.join() !== long.starts.join())
            wrong.push(`${name(code)} dans ${JSON.stringify(text)}`);
        }
      }
      for (const text of [`Œ${c}${c}x`, `ẞ${c}x`, `Ǆ${c}${c}`]) {
        const [short, long] = [foldMap(text), foldMapByPiece(text)];
        if (short.folded !== long.folded || short.ends.join() !== long.ends.join())
          wrong.push(`${name(code)} après une lettre double`);
      }
    }
    expect(wrong).toEqual([]);
    // Le cas de la relecture : « Œ » puis deux accents aigus grecs (U+1FFD, qui se décompose en
    // U+00B4, un séparateur) : quatre unités de chaque côté, mais « e » vient de « Œ ».
    expect(findFolded('Œ\u1FFD\u1FFDx', 'e')).toEqual([{ start: 0, end: 1 }]);
    expect(findFolded('Œ´´x', 'e')).toEqual([{ start: 0, end: 1 }]);
    expect(findFolded('ẞ\u1FEFa', 'a')).toEqual([{ start: 2, end: 3 }]);
    // Les majuscules de la table quittent le chemin court comme leurs minuscules.
    for (const letter of foldSuite.letters) {
      if (letter.to.length !== letter.from.length) expect(foldsInPlace(letter.from)).toBe(false);
      expect(foldMap(`a${letter.from}b`)).toEqual(foldMapByPiece(`a${letter.from}b`));
    }
    // Le cas courant le prend toujours.
    for (const text of ['Porte-monnaie d’été', 'Đorđe Balašević', 'Привет, мир', '日本語 ab'])
      expect(foldsInPlace(text), text).toBe(true);
  });

  it('ne garde que les passages entiers quand on le demande', () => {
    const whole = (text: string, query: string) =>
      mark(text, findFolded(text, foldQuery(query), Infinity, true));
    // La saisie couvre la lettre double en entier.
    expect(whole('Cœur', 'coeur')).toBe('[Cœur]');
    expect(whole('Cœur', 'coe')).toBe('[Cœ]ur');
    expect(whole('Cœur', 'oe')).toBe('C[œ]ur');
    expect(whole('Straße', 'ss')).toBe('Stra[ß]e');
    expect(whole('ﬁn du ﬁlm', 'fi')).toBe('[ﬁ]n du [ﬁ]lm');
    // Elle n'en couvre qu'une moitié : pas un passage.
    expect(whole('Cœur', 'co')).toBe('Cœur');
    expect(whole('Cœur et œuvre', 'e')).toBe('Cœur [e]t œuvr[e]');
    expect(whole('Cœur', 'o')).toBe('Cœur');
    expect(whole('Cœur', 'eur')).toBe('Cœur');
    expect(whole('Straße', 's')).toBe('[S]traße');
    expect(whole('ﬁn du ﬁlm', 'i')).toBe('ﬁn du ﬁlm');
    // Une moitié écartée ne cache pas le passage entier qui suit.
    expect(whole('œ oe', 'e')).toBe('œ o[e]');
    expect(whole('ßs', 's')).toBe('ß[s]');
    expect(whole('œo', 'eo')).toBe('œo');
    // Un accent ne coupe rien, une suite de séparateurs non plus.
    expect(whole('Été', 'e')).toBe('[É]t[é]');
    expect(whole('e\u0301te\u0301', 'e')).toBe('[e\u0301]t[e\u0301]');
    expect(whole('porte — monnaie', 'porte monnaie')).toBe('[porte — monnaie]');
    // Sans le demander : au plus près, moitiés comprises (extrait d'un résultat).
    expect(mark('Cœur', findFolded('Cœur', 'co'))).toBe('[Cœ]ur');
  });

  it('reconnaît une valeur faite de séparateurs seuls', () => {
    for (const text of ['-', "'", ' ', ' — ', '«»', '\u00A0', '\u1FFD', '- \u2019'])
      expect(isOnlySeparators(text), JSON.stringify(text)).toBe(true);
    for (const text of ['', 'a', '-a', 'a-', '.', '…', '\u0301', '!'])
      expect(isOnlySeparators(text), JSON.stringify(text)).toBe(false);
  });

  it('trouve plusieurs passages sans chevauchement, et ne coupe pas une lettre double', () => {
    expect(mark('œœœ', findFolded('œœœ', 'oe'))).toBe('[œ][œ][œ]');
    // « eo » est à cheval sur deux « œ » : les deux sont pris, et la suite repart après eux.
    expect(mark('œœœœ', findFolded('œœœœ', 'eo'))).toBe('[œœ][œœ]');
    expect(mark('aaaa', findFolded('aaaa', 'aa'))).toBe('[aa][aa]');
    expect(findFolded('abc', '')).toEqual([]);
    expect(findFolded('a a a a', 'a', 2)).toHaveLength(2);
  });

  it('surligne le mot entier qui commence par la saisie, pas un milieu de mot', () => {
    expect(mark('Le cœur', [findFoldedWord('Le cœur', 'eur') ?? { start: 0, end: 0 }])).toBe(
      '[]Le cœur',
    );
    expect(findFoldedWord('Le cœur', 'eur')).toBeNull();
    expect(findFoldedWord('encore, cœur', 'co')).toEqual({ start: 8, end: 12 });
  });
});
