import { describe, expect, it } from 'vitest';
import {
  colToLetters,
  evaluateExpression,
  evaluateSheet,
  expandRange,
  type FormulaValue,
  formatValue,
  FUNCTIONS_HELP,
  isError,
  lettersToCol,
  localizeFormula,
  parseLiteral,
  parseRef,
  referencedCells,
  toNumber,
  toRef,
} from './index';

/** Code d'erreur, ou la valeur elle-même. */
const code = (v: FormulaValue): unknown => (isError(v) ? v.code : v);
const ev = (expr: string, cells: Record<string, FormulaValue> = {}): unknown =>
  code(evaluateExpression(expr, { getCell: (ref) => cells[ref] ?? null }));

describe('opérateurs', () => {
  it('respecte les priorités', () => {
    expect(ev('=1+2*3')).toBe(7);
    expect(ev('=(1+2)*3')).toBe(9);
    expect(ev('=2^3^2')).toBe(64); // associativité à gauche, comme Excel
    expect(ev('=-2^2')).toBe(4); // le signe passe avant ^
    expect(ev('=2^-1')).toBe(0.5);
    expect(ev('=10-4-3')).toBe(3);
    expect(ev('=12/4/3')).toBe(1);
    expect(ev('=1+2&3')).toBe('33');
    expect(ev('=1+1=2')).toBe(true);
  });

  it('gère le pourcentage suffixe', () => {
    expect(ev('=50%')).toBe(0.5);
    expect(ev('=200*15%')).toBe(30);
    expect(ev('=10%%')).toBe(0.001);
  });

  it('concatène avec &', () => {
    expect(ev('="a"&"b"&1')).toBe('ab1');
    expect(ev('="x"&1.5')).toBe('x1,5');
    expect(ev('="ok "&VRAI')).toBe('ok VRAI');
    expect(ev('=A1&"!"')).toBe('!');
  });

  it('compare les valeurs', () => {
    expect(ev('=1<2')).toBe(true);
    expect(ev('=2<=2')).toBe(true);
    expect(ev('=3<>3')).toBe(false);
    expect(ev('="abc"="ABC"')).toBe(true);
    expect(ev('="a"<"B"')).toBe(true);
    expect(ev('=1<"a"')).toBe(true); // nombres < textes
    expect(ev('=0.1+0.2=0.3')).toBe(true);
    expect(ev('=A1=0')).toBe(true);
    expect(ev('=A1=""')).toBe(true);
  });

  it('accepte nombres, textes et booléens littéraux', () => {
    expect(ev('=1.5e3')).toBe(1500);
    expect(ev('=.5')).toBe(0.5);
    expect(ev('="il dit ""salut"""')).toBe('il dit "salut"');
    expect(ev('=vrai')).toBe(true);
    expect(ev('=FALSE')).toBe(false);
    expect(ev('42')).toBe(42); // sans « = »
    expect(ev('=  1 +  2 ')).toBe(3);
  });

  it('coerce textes numériques et booléens', () => {
    expect(ev('="3"+1')).toBe(4);
    expect(ev('="3,5"*2')).toBe(7);
    expect(ev('=VRAI+1')).toBe(2);
    expect(ev('="abc"+1')).toBe('#VALUE!');
    expect(ev('=-A1')).toBe(0);
  });

  it('nettoie le bruit binaire', () => {
    expect(ev('=0.1+0.2')).toBe(0.3);
    expect(ev('=-0*5')).toBe(0);
  });
});

describe('erreurs', () => {
  it('division par zéro', () => {
    expect(ev('=1/0')).toBe('#DIV/0!');
    expect(ev('=MOD(5;0)')).toBe('#DIV/0!');
    expect(ev('=MOYENNE(A1:A3)')).toBe('#DIV/0!');
  });

  it('fonction ou nom inconnu', () => {
    expect(ev('=FOO(1)')).toBe('#NAME?');
    expect(ev('=bonjour')).toBe('#NAME?');
  });

  it('syntaxe invalide', () => {
    expect(ev('=1+')).toBe('#ERROR!');
    expect(ev('=(1+2')).toBe('#ERROR!');
    expect(ev('="abc')).toBe('#ERROR!');
    expect(ev('=1 2')).toBe('#ERROR!');
    expect(ev('=SOMME(1;2')).toBe('#ERROR!');
    expect(ev('=1 @ 2')).toBe('#ERROR!');
    expect(ev('=ARRONDI(1;2;3)')).toBe('#ERROR!'); // trop d'arguments
  });

  it('références invalides', () => {
    expect(ev('=A0')).toBe('#REF!');
    expect(code(evaluateExpression('=A1'))).toBe('#REF!'); // pas de getCell
    expect(code(evaluateExpression('=SOMME(A1:A2)'))).toBe('#REF!');
  });

  it("propage les erreurs et accepte les littéraux d'erreur", () => {
    expect(ev('=1+1/0')).toBe('#DIV/0!');
    expect(ev('=#N/A')).toBe('#N/A');
    expect(ev('=SOMME(A1:A2)', { A1: 1, A2: evaluateExpression('=1/0') })).toBe('#DIV/0!');
    expect(ev('=RACINE(-1)')).toBe('#NUM!');
    expect(ev('=0^0')).toBe('#NUM!');
    expect(ev('=A1:A2+1', { A1: 1, A2: 2 })).toBe('#VALUE!');
  });

  it('donne un message français', () => {
    const v = evaluateExpression('=1/0');
    expect(isError(v) && v.message).toBe('Division par zéro');
  });

  it('une expression vide vaut null', () => {
    expect(evaluateExpression('')).toBeNull();
    expect(evaluateExpression('=')).toBeNull();
  });
});

describe('fonctions', () => {
  const cells = { A1: 1, A2: 2, A3: 3, A4: 'texte', A5: null, B1: 10, B2: 20, B3: 30 };

  it('agrège des plages en ignorant textes et vides', () => {
    expect(ev('=SUM(A1:A5)', cells)).toBe(6);
    expect(ev('=SOMME(A1:A3;B1:B3;100)', cells)).toBe(166);
    expect(ev('=SOMME(A1:A3,B1)', cells)).toBe(16);
    expect(ev('=MOYENNE(A1:A5)', cells)).toBe(2);
    expect(ev('=AVERAGE(B1:B3)', cells)).toBe(20);
    expect(ev('=MIN(A1:B3)', cells)).toBe(1);
    expect(ev('=MAX(A1:B3)', cells)).toBe(30);
    expect(ev('=MAX(A4:A5)', cells)).toBe(0);
    expect(ev('=NB(A1:A5)', cells)).toBe(3);
    expect(ev('=COUNT(1;"2";"x")', cells)).toBe(2);
    expect(ev('=NBVAL(A1:A5)', cells)).toBe(4);
    expect(ev('=PRODUIT(A1:A3)', cells)).toBe(6);
    expect(ev('=MEDIANE(A1:A3;B1)', cells)).toBe(2.5);
    expect(ev('=MEDIAN(3;1;2)', cells)).toBe(2);
    expect(ev('=SOMME("a")', cells)).toBe('#VALUE!');
    expect(ev('=SOMME(A4)', cells)).toBe(0); // une référence se comporte comme une plage
  });

  it('gère les plages aux coins inversés', () => {
    expect(ev('=SOMME(B3:A1)', cells)).toBe(66);
  });

  it('arrondit comme Excel', () => {
    expect(ev('=ROUND(2.5)')).toBe(3);
    expect(ev('=ARRONDI(-2.5;0)')).toBe(-3);
    expect(ev('=ARRONDI(1.005;2)')).toBe(1.01);
    expect(ev('=ARRONDI(1234;-2)')).toBe(1200);
    expect(ev('=ARRONDI.SUP(1.21;1)')).toBe(1.3);
    expect(ev('=ROUNDUP(-1.21;1)')).toBe(-1.3);
    expect(ev('=ARRONDI.INF(1.29;1)')).toBe(1.2);
    expect(ev('=ROUNDDOWN(-1.29;1)')).toBe(-1.2);
  });

  it('fonctions mathématiques', () => {
    expect(ev('=ABS(-4)')).toBe(4);
    expect(ev('=RACINE(16)')).toBe(4);
    expect(ev('=SQRT(2)^2')).toBe(2);
    expect(ev('=PUISSANCE(2;10)')).toBe(1024);
    expect(ev('=POWER(0;-1)')).toBe('#DIV/0!');
    expect(ev('=MOD(10;3)')).toBe(1);
    expect(ev('=MOD(-3;2)')).toBe(1); // signe du diviseur
    expect(ev('=ENT(-2.5)')).toBe(-3);
    expect(ev('=INT(2.9)')).toBe(2);
    expect(ev('=PI()')).toBeCloseTo(Math.PI);
    const r = evaluateExpression('=ALEA()');
    expect(typeof r === 'number' && r >= 0 && r < 1).toBe(true);
  });

  it('SI et SIERREUR', () => {
    expect(ev('=SI(1>2;"oui";"non")')).toBe('non');
    expect(ev('=IF(TRUE,"oui","non")')).toBe('oui');
    expect(ev('=SI(FAUX;1)')).toBe(false);
    expect(ev('=SI(1;1;1/0)')).toBe(1); // la branche inutile n'est pas évaluée
    expect(ev('=SI("x";1;2)')).toBe('#VALUE!');
    expect(ev('=SIERREUR(1/0;0)')).toBe(0);
    expect(ev('=IFERROR(5;0)')).toBe(5);
    expect(ev('=SIERREUR(FOO();"?")')).toBe('?');
  });

  it('ET, OU, NON', () => {
    expect(ev('=ET(VRAI;1>0)')).toBe(true);
    expect(ev('=AND(TRUE,FALSE)')).toBe(false);
    expect(ev('=OU(FAUX;0;1)')).toBe(true);
    expect(ev('=OR(FALSE)')).toBe(false);
    expect(ev('=NON(VRAI)')).toBe(false);
    expect(ev('=NOT(0)')).toBe(true);
    expect(ev('=ET(A4:A5)', cells)).toBe('#VALUE!');
  });

  it('fonctions de texte', () => {
    expect(ev('=CONCATENER("a";1;VRAI)')).toBe('a1VRAI');
    expect(ev('=CONCAT(A1:A3)', cells)).toBe('123');
    expect(ev('=NBCAR("héllo")')).toBe(5);
    expect(ev('=LEN("")')).toBe(0);
    expect(ev('=MAJUSCULE("éte")')).toBe('ÉTE');
    expect(ev('=LOWER("ABC")')).toBe('abc');
    expect(ev('=SUPPRESPACE("  a   b  ")')).toBe('a b');
    expect(ev('=GAUCHE("Bonjour";3)')).toBe('Bon');
    expect(ev('=LEFT("Bonjour")')).toBe('B');
    expect(ev('=DROITE("Bonjour";4)')).toBe('jour');
    expect(ev('=RIGHT("ab";10)')).toBe('ab');
    expect(ev('=GAUCHE("ab";-1)')).toBe('#VALUE!');
    expect(ev('=STXT("Bonjour";4;2)')).toBe('jo');
  });

  it('dates', () => {
    const ctx = { now: () => new Date(2026, 9, 20, 9, 5) };
    expect(evaluateExpression('=AUJOURDHUI()', ctx)).toBe('2026-10-20');
    expect(evaluateExpression('=TODAY()', ctx)).toBe('2026-10-20');
    expect(evaluateExpression('=MAINTENANT()', ctx)).toBe('2026-10-20T09:05');
    expect(ev('=JOURS("2026-03-01";"2026-02-01")')).toBe(28);
    expect(ev('=DAYS("2024-03-01","2024-02-01")')).toBe(29);
    expect(ev('=JOURS("01/01/2027";"2026-12-25T18:00")')).toBe(7);
    expect(ev('=JOURS("2026-02-30";"2026-01-01")')).toBe('#VALUE!');
    expect(ev('=JOURS("demain";"2026-01-01")')).toBe('#VALUE!');
  });

  it("fonctions d'information", () => {
    expect(ev('=ESTVIDE(A5)', cells)).toBe(true);
    expect(ev('=ESTNUM(A1)', cells)).toBe(true);
    expect(ev('=ESTTEXTE(A4)', cells)).toBe(true);
    expect(ev('=ESTERREUR(1/0)')).toBe(true);
  });

  it('noms insensibles à la casse et aux accents, séparateurs , et ;', () => {
    expect(ev('=somme(1;2)')).toBe(3);
    expect(ev('=Sum(1,2)')).toBe(3);
    expect(ev('=MÉDIANE(1;2;3)')).toBe(2);
    expect(ev('=arrondi.sup(1.1)')).toBe(2);
  });

  it('imbrique les fonctions', () => {
    expect(ev('=SI(SOMME(A1:A3)>5;ARRONDI(MOYENNE(B1:B3)/3;2);"petit")', cells)).toBe(6.67);
    expect(ev('=MAJUSCULE(GAUCHE(CONCAT("ab";"cd");3))&NBCAR("xy")')).toBe('ABC2');
  });

  it('accepte les arguments omis', () => {
    expect(ev('=ARRONDI(2.4;)')).toBe(2);
  });
});

describe('NB.SI et SOMME.SI', () => {
  const cells = {
    A1: 3,
    A2: 7,
    A3: 10,
    A4: 'pomme',
    A5: 'Poire',
    A6: null,
    A7: '7',
    B1: 1,
    B2: 2,
    B3: 3,
    B4: 4,
    B5: 5,
    B6: 6,
    B7: 7,
  };

  it('critères numériques', () => {
    expect(ev('=NB.SI(A1:A7;">5")', cells)).toBe(3);
    expect(ev('=COUNTIF(A1:A7,"<=7")', cells)).toBe(3);
    expect(ev('=NB.SI(A1:A7;7)', cells)).toBe(2); // 7 et "7"
    expect(ev('=NB.SI(A1:A7;"<>7")', cells)).toBe(5);
  });

  it('critères texte, jokers et vides', () => {
    expect(ev('=NB.SI(A1:A7;"POMME")', cells)).toBe(1);
    expect(ev('=NB.SI(A1:A7;"=po*")', cells)).toBe(2);
    expect(ev('=NB.SI(A1:A7;"p?ire")', cells)).toBe(1);
    expect(ev('=NB.SI(A1:A7;"")', cells)).toBe(1);
    expect(ev('=NB.SI(A1:A7;"<>")', cells)).toBe(6);
  });

  it('additionne selon un critère', () => {
    expect(ev('=SOMME.SI(A1:A7;">5")', cells)).toBe(17);
    expect(ev('=SUMIF(A1:A7,">5",B1:B7)', cells)).toBe(12);
    expect(ev('=SOMME.SI(A1:A7;"p*";B1:B7)', cells)).toBe(9);
  });
});

describe('prop()', () => {
  const props: Record<string, FormulaValue> = { Prix: 12.5, Quantité: 4, Nom: 'Stylo' };
  const ctx = { getProp: (name: string) => props[name] ?? null };

  it('lit les propriétés de la ligne', () => {
    expect(evaluateExpression('prop("Prix") * prop("Quantité")', ctx)).toBe(50);
    expect(evaluateExpression('=PROP("Nom") & " x" & prop("Quantité")', ctx)).toBe('Stylo x4');
    expect(evaluateExpression('=SI(prop("Prix")>10;"cher";"ok")', ctx)).toBe('cher');
    expect(evaluateExpression('=prop("Absent")', ctx)).toBeNull();
  });

  it('vaut #NAME? hors base de données', () => {
    expect(code(evaluateExpression('=prop("Prix")'))).toBe('#NAME?');
  });
});

describe('evaluateSheet', () => {
  it('calcule les littéraux et les formules', () => {
    const out = evaluateSheet({
      A1: '10',
      A2: '3,5',
      A3: '=A1*A2',
      A4: '',
      A5: 'bonjour',
      A6: 'VRAI',
    });
    expect(out).toEqual({ A1: 10, A2: 3.5, A3: 35, A4: null, A5: 'bonjour', A6: true });
  });

  it("résout une chaîne de dépendances dans n'importe quel ordre", () => {
    const out = evaluateSheet({
      A1: '=A2+1',
      A2: '=A3*2',
      A3: '=SOMME(B1:B3)',
      B1: '1',
      B2: '2',
      B3: '=B1+B2',
    });
    expect(out.A1).toBe(13);
    expect(out.B3).toBe(3);
  });

  it('supporte une longue chaîne sans déborder la pile', () => {
    const cells: Record<string, string> = { A1: '1' };
    for (let i = 2; i <= 5000; i++) cells[`A${i}`] = `=A${i - 1}+1`;
    expect(evaluateSheet(cells).A5000).toBe(5000);
  });

  it('détecte les cycles', () => {
    const out = evaluateSheet({ A1: '=B1', B1: '=A1', C1: '=A1+1', D1: '5' });
    expect(code(out.A1)).toBe('#CYCLE!');
    expect(code(out.B1)).toBe('#CYCLE!');
    expect(code(out.C1)).toBe('#CYCLE!');
    expect(out.D1).toBe(5);
  });

  it("détecte l'auto-référence, même via une plage ou SIERREUR", () => {
    expect(code(evaluateSheet({ A1: '=A1+1' }).A1)).toBe('#CYCLE!');
    expect(code(evaluateSheet({ A1: '1', A3: '=SOMME(A1:A3)' }).A3)).toBe('#CYCLE!');
    const out = evaluateSheet({ A1: '=SIERREUR(B1;0)', B1: '=A1+1' });
    expect(code(out.A1)).toBe('#CYCLE!');
    expect(code(out.B1)).toBe('#CYCLE!');
  });

  it('normalise les clés et les références absolues', () => {
    const out = evaluateSheet({ a1: '2', B1: '=$A$1*a1' });
    expect(out).toEqual({ A1: 2, B1: 4 });
  });

  it('transforme les erreurs de syntaxe en #ERROR!', () => {
    const out = evaluateSheet({ A1: '=1+', B1: '=A1' });
    expect(code(out.A1)).toBe('#ERROR!');
    expect(code(out.B1)).toBe('#ERROR!');
  });

  it('propage les erreurs entre cellules', () => {
    const out = evaluateSheet({ A1: '=1/0', A2: '=A1*2', A3: '=SIERREUR(A2;-1)' });
    expect(code(out.A2)).toBe('#DIV/0!');
    expect(out.A3).toBe(-1);
  });
});

describe('parseLiteral', () => {
  it('lit les nombres français', () => {
    expect(parseLiteral('42')).toBe(42);
    expect(parseLiteral('-3.5')).toBe(-3.5);
    expect(parseLiteral('3,5')).toBe(3.5);
    expect(parseLiteral('12 %')).toBe(0.12);
    expect(parseLiteral('12%')).toBe(0.12);
    expect(parseLiteral('1 234,5')).toBe(1234.5);
    expect(parseLiteral('1 234 567')).toBe(1234567);
    expect(parseLiteral('  7  ')).toBe(7);
    expect(parseLiteral('1e3')).toBe(1000);
  });

  it('lit les booléens', () => {
    expect(parseLiteral('VRAI')).toBe(true);
    expect(parseLiteral('faux')).toBe(false);
    expect(parseLiteral('TRUE')).toBe(true);
    expect(parseLiteral('False')).toBe(false);
  });

  it('garde le reste en texte', () => {
    expect(parseLiteral('')).toBeNull();
    expect(parseLiteral('   ')).toBeNull();
    expect(parseLiteral('bonjour')).toBe('bonjour');
    expect(parseLiteral('06 12 34 56 78')).toBe('06 12 34 56 78');
    expect(parseLiteral('1,2,3')).toBe('1,2,3');
    expect(parseLiteral("'42")).toBe('42');
  });
});

describe('toNumber', () => {
  it('coerce comme Excel', () => {
    expect(toNumber(3)).toBe(3);
    expect(toNumber(true)).toBe(1);
    expect(toNumber(null)).toBe(0);
    expect(toNumber('2,5')).toBe(2.5);
    expect(code(toNumber('abc') as FormulaValue)).toBe('#VALUE!');
    expect(code(toNumber('') as FormulaValue)).toBe('#VALUE!');
  });
});

describe('formatValue', () => {
  it('format automatique', () => {
    expect(formatValue(3.5)).toBe('3,5');
    expect(formatValue(1 / 3)).toBe('0,3333333333');
    expect(formatValue(0.1 + 0.2)).toBe('0,3');
    expect(formatValue(1234567)).toBe('1234567');
    expect(formatValue(-0.5)).toBe('-0,5');
    expect(formatValue(1e20)).toBe('1E+20');
    expect(formatValue(true)).toBe('VRAI');
    expect(formatValue(false)).toBe('FAUX');
    expect(formatValue(null)).toBe('');
    expect(formatValue('abc')).toBe('abc');
    expect(formatValue(evaluateExpression('=1/0'))).toBe('#DIV/0!');
  });

  it('formats nombre, monétaire et pourcentage', () => {
    expect(formatValue(1234.5, 'number')).toBe('1 234,50');
    expect(formatValue(-1234567.891, 'number')).toBe('-1 234 567,89');
    expect(formatValue(1234.5, 'currency')).toBe('1 234,50 €');
    expect(formatValue(1.005, 'currency')).toBe('1,01 €');
    expect(formatValue(0.12, 'percent')).toBe('12 %');
    expect(formatValue(0.125, 'percent')).toBe('12,5 %');
    expect(formatValue('x', 'currency')).toBe('x');
  });
});

describe('références', () => {
  it('convertit colonnes et lettres', () => {
    expect(colToLetters(0)).toBe('A');
    expect(colToLetters(25)).toBe('Z');
    expect(colToLetters(26)).toBe('AA');
    expect(colToLetters(701)).toBe('ZZ');
    expect(colToLetters(702)).toBe('AAA');
    expect(lettersToCol('A')).toBe(0);
    expect(lettersToCol('aa')).toBe(26);
    expect(lettersToCol('ZZ')).toBe(701);
    for (const i of [0, 5, 27, 400, 16383]) expect(lettersToCol(colToLetters(i))).toBe(i);
  });

  it('analyse et construit des références', () => {
    expect(parseRef('B3')).toEqual({ col: 1, row: 2 });
    expect(parseRef('$B$3')).toEqual({ col: 1, row: 2 });
    expect(parseRef('b$3')).toEqual({ col: 1, row: 2 });
    expect(parseRef('A0')).toBeNull();
    expect(parseRef('3B')).toBeNull();
    expect(parseRef('ABCD1')).toBeNull();
    expect(toRef(1, 2)).toBe('B3');
    expect(toRef(26, 0)).toBe('AA1');
  });

  it('développe les plages', () => {
    expect(expandRange('A1:B2')).toEqual([
      ['A1', 'B1'],
      ['A2', 'B2'],
    ]);
    expect(expandRange('B2:A1')).toEqual(expandRange('A1:B2'));
    expect(expandRange('$A$1:A3')).toEqual([['A1'], ['A2'], ['A3']]);
    expect(expandRange('C5')).toEqual([['C5']]);
    expect(expandRange('A1:?')).toEqual([]);
  });

  it("liste les références d'une formule", () => {
    expect(referencedCells('=A1+$b$2*SOMME(C1:C3)')).toEqual(['A1', 'B2', 'C1', 'C2', 'C3']);
    expect(referencedCells('=A1+A1')).toEqual(['A1']);
    expect(referencedCells('=LOG10(2)&"A1"')).toEqual([]);
    expect(referencedCells('=SOMME(A1;B2 "incomplet')).toEqual(['A1', 'B2']);
  });
});

describe('FUNCTIONS_HELP', () => {
  it('décrit les fonctions en français et en anglais', () => {
    const names = FUNCTIONS_HELP.map((f) => f.name);
    for (const n of ['SOMME', 'SUM', 'NB.SI', 'COUNTIF', 'SIERREUR', 'PROP', 'AUJOURDHUI'])
      expect(names).toContain(n);
    const somme = FUNCTIONS_HELP.find((f) => f.name === 'SOMME');
    expect(somme?.signature).toMatch(/^SOMME\(/);
    expect(somme?.description.length).toBeGreaterThan(0);
  });
});

describe('localizeFormula', () => {
  it('écrit les fonctions en anglais ou en français, sans toucher aux textes', () => {
    expect(localizeFormula('=SOMME(A1:A3) + MOYENNE(B1; B2)', true)).toBe(
      '=SUM(A1:A3) + AVERAGE(B1; B2)',
    );
    expect(localizeFormula('SI(A1 > 0; "SOMME(x)"; NB.SI(B1:B3; ">1"))', true)).toBe(
      'IF(A1 > 0; "SOMME(x)"; COUNTIF(B1:B3; ">1"))',
    );
    expect(localizeFormula('=SUM(A1) + MIN(B1)', false)).toBe('=SOMME(A1) + MIN(B1)');
    expect(localizeFormula('=INCONNUE(1) + A1', true)).toBe('=INCONNUE(1) + A1');
  });
});
