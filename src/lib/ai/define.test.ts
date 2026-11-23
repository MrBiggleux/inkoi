import { describe, expect, it } from 'vitest';
import {
  cachedDefinition,
  contextAround,
  definableTerm,
  definitionKey,
  definitionNote,
  definitionPrompt,
  parseDefinition,
  rememberDefinition,
} from './define';

describe('définition par l’IA', () => {
  it('accepte un mot ou une expression courte, pas un paragraphe', () => {
    expect(definableTerm('  prendre  le large ')).toBe('prendre le large');
    expect(definableTerm('1234')).toBeNull();
    expect(definableTerm('')).toBeNull();
    expect(definableTerm('mot '.repeat(30))).toBeNull();
  });

  it('envoie la phrase qui entoure l’expression, pas tout le texte', () => {
    const text =
      'Le matin était calme. Il a consulté un avocat pour son divorce. Le soir, il a mangé.';
    const from = text.indexOf('avocat');
    expect(contextAround(text, from, from + 'avocat'.length)).toBe(
      'Il a consulté un avocat pour son divorce.',
    );
    const long = `${'x '.repeat(300)}phare ${'y '.repeat(300)}`;
    const at = long.indexOf('phare');
    const context = contextAround(long, at, at + 5);
    expect(context.length).toBeLessThan(460);
    expect(context.startsWith('…')).toBe(true);
    expect(context.endsWith('…')).toBe(true);
  });

  it('demande la réponse dans la langue de l’interface', () => {
    expect(definitionPrompt('avocat', 'Il a vu un avocat.', 'en')).toContain('Réponds en anglais');
    expect(definitionPrompt('avocat', 'Il a vu un avocat.', 'fr')).toContain('« avocat »');
  });

  it('lit le JSON, même entouré de texte ou d’un bloc de code', () => {
    const answer =
      'Voici :\n```json\n{"lemma":"avocat","partOfSpeech":"nom masculin","senses":["Personne qui défend en justice.","Fruit de l’avocatier."],"register":"","synonyms":["défenseur","conseil"]}\n```';
    const d = parseDefinition(answer, 'avocats');
    expect(d).toEqual({
      lemma: 'avocat',
      partOfSpeech: 'nom masculin',
      senses: ['Personne qui défend en justice.', 'Fruit de l’avocatier.'],
      register: undefined,
      synonyms: ['défenseur', 'conseil'],
    });
    expect(definitionNote(d)).toBe('avocat (nom masculin) : Personne qui défend en justice.');
  });

  it('se replie sur le texte quand le modèle ne suit pas le format', () => {
    const d = parseDefinition('<think>…</think>Un avocat est un juriste.', 'avocat');
    expect(d.senses).toEqual(['Un avocat est un juriste.']);
    expect(d.lemma).toBe('avocat');
    expect(parseDefinition('{"senses": []}', 'x').senses).toEqual(['{"senses": []}']);
  });

  it('garde les réponses de la session', () => {
    const key = definitionKey('Phare', 'Le phare brille.', 'fr');
    expect(cachedDefinition(key)).toBeUndefined();
    rememberDefinition(key, { lemma: 'phare', senses: ['Tour à feu.'], synonyms: [] });
    expect(cachedDefinition(definitionKey('phare', 'Le phare brille.', 'fr'))?.lemma).toBe('phare');
  });
});
