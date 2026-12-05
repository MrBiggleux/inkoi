import { Editor, getSchema, type JSONContent } from '@tiptap/core';
import { Node } from '@tiptap/pm/model';
import StarterKit from '@tiptap/starter-kit';
import { describe, expect, it } from 'vitest';
import {
  findMatches,
  PageSearch,
  replaceAll,
  replaceCurrent,
  searchState,
  setSearchQuery,
} from './pageSearch';
import { foldSuite } from '@/test/foldSuite';

const schema = getSchema([StarterKit]);
const doc = (...paragraphs: unknown[]) =>
  Node.fromJSON(schema, { type: 'doc', content: paragraphs });
const p = (...content: unknown[]) => ({ type: 'paragraph', content });
const text = (value: string, marks?: unknown[]) => ({ type: 'text', text: value, marks });

/** Texte trouvé à chaque occurrence. */
const found = (d: Node, query: string) =>
  findMatches(d, query).map((m) => d.textBetween(m.from, m.to));

describe('recherche dans la page', () => {
  it('ignore la casse et les accents', () => {
    const d = doc(p(text('Été comme hiver, l’été passe.')), p(text('ETE')));
    expect(found(d, 'ete')).toEqual(['Été', 'été', 'ETE']);
    expect(found(d, 'ÉTÉ')).toEqual(['Été', 'été', 'ETE']);
  });

  it('traverse les marques, pas les paragraphes', () => {
    const d = doc(
      p(text('bon'), text('jour', [{ type: 'bold' }])),
      p(text('bon')),
      p(text('jour')),
    );
    expect(found(d, 'bonjour')).toEqual(['bonjour']);
    expect(found(d, 'bon')).toHaveLength(2);
  });

  it('garde les positions avec des caractères hors du plan de base', () => {
    const d = doc(p(text('🙂 café 🙂 café')));
    expect(found(d, 'cafe')).toEqual(['café', 'café']);
  });

  it('ne trouve rien pour une recherche vide ou absente', () => {
    const d = doc(p(text('texte')));
    expect(findMatches(d, '')).toEqual([]);
    expect(findMatches(d, '   ')).toEqual([]);
    expect(findMatches(d, 'zzz')).toEqual([]);
  });

  it('ne chevauche pas deux occurrences', () => {
    expect(found(doc(p(text('aaaa'))), 'aa')).toEqual(['aa', 'aa']);
  });
});

/*
 * Règle commune du repli (#520) : la suite partagée avec le cœur dit ce qui est trouvé, et où
 * tombe le surlignage quand le texte trouvé n'a pas la longueur de la saisie.
 */
describe('recherche dans la page : suite du repli partagée avec le cœur', () => {
  it.each(foldSuite.finds)('trouve : $name', ({ query, text: value, found: expected }) => {
    expect(findMatches(doc(p(text(value))), query).length > 0).toBe(expected);
  });

  it.each(foldSuite.highlights)('surligne : $name', ({ query, text: value, part }) => {
    const d = doc(p(text(value)));
    let marked = '';
    let at = 1;
    for (const m of findMatches(d, query)) {
      marked += `${d.textBetween(at, m.from)}[${d.textBetween(m.from, m.to)}]`;
      at = m.to;
    }
    expect(marked + d.textBetween(at, d.content.size - 1)).toBe(part);
  });

  it('surligne le texte trouvé en entier quand sa longueur diffère de la saisie', () => {
    expect(found(doc(p(text('Un Cœur, la Straße.'))), 'coeur')).toEqual(['Cœur']);
    expect(found(doc(p(text('Un Cœur, la Straße.'))), 'strasse')).toEqual(['Straße']);
    // Une lettre double que la saisie couvre en entier est prise, à travers les marques.
    const d = doc(p(text('c'), text('œ', [{ type: 'bold' }]), text('ur')));
    expect(found(d, 'coe')).toEqual(['cœ']);
    expect(found(d, 'oeur')).toEqual(['œur']);
    expect(found(d, 'oe')).toEqual(['œ']);
  });

  it('ne trouve pas la moitié d’une lettre double', () => {
    // Une occurrence commence et finit à la frontière d'un caractère du texte : « e » n'est pas
    // dans « œ », ni « s » dans « ß ». Sur `main`, « e » ne trouvait pas « œ » non plus.
    const d = doc(p(text('Cœur et œuvre, Straße, ﬁn du ﬁlm.')));
    expect(found(d, 'co')).toEqual([]);
    expect(found(d, 'eur')).toEqual([]);
    expect(found(d, 'o')).toEqual([]);
    expect(found(d, 'e')).toEqual(['e', 'e', 'e']);
    expect(found(d, 's')).toEqual(['S']);
    expect(found(d, 'ss')).toEqual(['ß']);
    expect(found(d, 'i')).toEqual([]);
    expect(found(d, 'fi')).toEqual(['ﬁ', 'ﬁ']);
    // Les accents gardent leur comportement : « e » trouve « é », composé ou non.
    expect(found(doc(p(text('Été, e\u0301te\u0301'))), 'e')).toEqual([
      'É',
      'é',
      'e\u0301',
      'e\u0301',
    ]);
  });

  it('trouve avec ou sans les caractères spéciaux', () => {
    const d = doc(p(text('Aujourd’hui, le porte-monnaie « neuf ».')));
    expect(found(d, 'aujourd hui')).toEqual(['Aujourd’hui']);
    expect(found(d, "aujourd'hui")).toEqual(['Aujourd’hui']);
    expect(found(d, 'porte monnaie')).toEqual(['porte-monnaie']);
    expect(found(d, 'porte—monnaie')).toEqual(['porte-monnaie']);
    // Un guillemet au bord de la saisie ne compte pas.
    expect(found(d, '"neuf"')).toEqual(['neuf']);
    expect(found(d, '«neuf»')).toEqual(['neuf']);
  });

  it('garde une espace tapée au bord de la saisie', () => {
    const d = doc(p(text('des amis de génie')));
    expect(found(d, 'de')).toEqual(['de', 'de']);
    expect(found(d, 'de ')).toEqual(['de ']);
    expect(found(d, ' de')).toEqual([' de']);
  });

  it('cherche tel quel une saisie faite de séparateurs seuls', () => {
    // « — » ne trouve que les tirets cadratins : « tout remplacer » ne touche pas aux espaces,
    // aux apostrophes ni aux traits d'union, qui se replient pourtant tous en une espace.
    const d = doc(p(text('Oui — non, porte-monnaie d’été — fin')));
    expect(found(d, '—')).toEqual(['—', '—']);
    expect(found(d, '-')).toEqual(['-']);
    expect(found(d, '’')).toEqual(['’']);
    // Les espaces tapées au bord comptent, comme pour une saisie repliée.
    expect(found(d, ' — ')).toEqual([' — ', ' — ']);
    expect(found(d, '— ')).toEqual(['— ', '— ']);
    expect(found(doc(p(text('porte—monnaie — fin'))), ' — ')).toEqual([' — ']);
    expect(found(d, '   ')).toEqual([]);
  });

  describe('remplacer', () => {
    // jsdom ne fait pas défiler : la recherche amène l'occurrence courante par `scrollIntoView`.
    Element.prototype.scrollIntoView ??= () => {};
    const editing = (value: string, query: string) => {
      const editor = new Editor({
        extensions: [StarterKit, PageSearch],
        content: { type: 'doc', content: [p(text(value))] } as JSONContent,
      });
      setSearchQuery(editor, query);
      return editor;
    };
    /** Texte après « tout remplacer ». */
    const replaced = (value: string, query: string, replacement: string) => {
      const editor = editing(value, query);
      replaceAll(editor, replacement);
      const result = editor.getText();
      editor.destroy();
      return result;
    };

    it('ne remplace jamais la moitié d’une lettre double', () => {
      // Cas de la relecture : ces remplacements donnaient « Céur ét éuvré », « kaur »,
      // « ztraze » et « In du Ilm ».
      expect(replaced('Cœur et œuvre', 'e', 'é')).toBe('Cœur ét œuvré');
      expect(replaced('Cœur', 'co', 'ka')).toBe('Cœur');
      expect(replaced('Straße', 's', 'z')).toBe('ztraße');
      expect(replaced('ﬁn du ﬁlm', 'i', 'I')).toBe('ﬁn du ﬁlm');
    });

    it('remplace la lettre double que la saisie couvre en entier', () => {
      expect(replaced('Un Cœur, un coeur', 'coeur', 'cor')).toBe('Un cor, un cor');
      expect(replaced('Cœur', 'coe', 'che')).toBe('cheur');
      expect(replaced('Cœur et œuvre', 'oe', 'e')).toBe('Ceur et euvre');
      expect(replaced('Straße', 'ss', 'ss')).toBe('Strasse');
      expect(replaced('Été', 'e', 'a')).toBe('ata');
    });

    it('remplace une occurrence à la fois, de la même façon', () => {
      const editor = editing('Cœur et œuvre', 'e');
      expect(searchState(editor.state).matches).toHaveLength(2);
      replaceCurrent(editor, 'a');
      replaceCurrent(editor, 'a');
      expect(editor.getText()).toBe('Cœur at œuvra');
      editor.destroy();
    });

    it('remplace des séparateurs seuls tels qu’ils sont tapés', () => {
      expect(replaced('Oui — non, porte-monnaie d’été', '—', '-')).toBe(
        'Oui - non, porte-monnaie d’été',
      );
      expect(replaced('Oui — non, porte—monnaie', ' — ', ', ')).toBe('Oui, non, porte—monnaie');
    });
  });

  it('garde les signes des écritures non latines', () => {
    // Comportement de la PR 517 : un signe d'une écriture non latine compte.
    const d = doc(p(text('कि की')));
    expect(found(d, 'कि')).toEqual(['कि']);
  });
});
