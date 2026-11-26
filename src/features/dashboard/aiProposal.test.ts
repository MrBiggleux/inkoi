import { describe, expect, it } from 'vitest';
import type { Property } from '@/features/database/model';
import { jsonOf, proposalPrompt, readProposals, schemaOf } from './aiProposal';

const properties: Property[] = [
  { id: 'p-title', name: 'Nom', type: 'title' },
  {
    id: 'p-stage',
    name: 'Étape',
    type: 'select',
    options: [
      { id: 'o1', name: 'Prospect', color: 'gray' },
      { id: 'o2', name: 'Signé', color: 'green' },
    ],
  },
  { id: 'p-amount', name: 'Montant', type: 'number' },
  { id: 'p-close', name: 'Clôture', type: 'date' },
  { id: 'p-total', name: 'Total', type: 'formula', formula: 'prop("Montant") * 2' },
  { id: 'p-files', name: 'Pièces', type: 'files' },
];

describe('tableau de bord proposé par l’IA (C6.4)', () => {
  it('n’envoie que le schéma, et l’échantillon seulement s’il est demandé', () => {
    expect(schemaOf(properties).map((p) => p.id)).not.toContain('p-files');
    expect(schemaOf(properties).find((p) => p.id === 'p-total')).toMatchObject({ computed: true });
    const input = { base: 'Ventes', view: null, properties, sample: [], wish: '' };
    const prompt = proposalPrompt(input, 'français');
    expect(prompt).toContain('« Ventes »');
    expect(prompt).toContain('"options":["Prospect","Signé"]');
    expect(prompt).not.toContain('Exemple de');
    const withSample = proposalPrompt(
      {
        ...input,
        wish: 'le chiffre signé',
        sample: [{ id: 'r1', title: 'Acme', cells: { 'p-amount': '1 200 €', 'p-stage': 'Signé' } }],
      },
      'français',
    );
    expect(withSample).toContain('Exemple de 1 lignes');
    expect(withSample).toContain('"Montant":"1 200 €"');
    expect(withSample).toContain('le chiffre signé');
  });

  it('lit le JSON d’une réponse, même entourée de texte ou d’un bloc de code', () => {
    expect(jsonOf('{"widgets":[]}')).toEqual({ widgets: [] });
    expect(jsonOf('Voici :\n```json\n{"widgets":[1]}\n```')).toEqual({ widgets: [1] });
    expect(jsonOf('Pas de JSON')).toBeNull();
    expect(jsonOf('{ cassé')).toBeNull();
  });

  it('garde les widgets valides et écarte les autres', () => {
    const answer = {
      widgets: [
        { type: 'count', title: 'Affaires', reason: 'Volume.' },
        { type: 'metric', title: 'CA', aggregate: { op: 'sum', property: 'p-amount' } },
        { type: 'metric', title: 'Somme de texte', aggregate: { op: 'sum', property: 'p-stage' } },
        { type: 'chart', title: 'Par étape', groupBy: { property: 'p-stage' }, chart: 'pie' },
        { type: 'chart', title: 'Formule', groupBy: { property: 'p-total' } },
        { type: 'chart', title: 'Par mois', groupBy: { property: 'p-close' }, chart: 'line' },
        { type: 'timeline', title: 'Inconnue', date: 'p-x' },
        { type: 'gauge', title: 'Type inconnu' },
      ],
    };
    const out = readProposals(answer, properties, 'base', 'v1');
    expect(out.map((p) => p.title)).toEqual(['Affaires', 'CA', 'Par étape', 'Par mois']);
    expect(out[1].query).toMatchObject({
      pageId: 'base',
      viewId: 'v1',
      aggregate: { op: 'sum', propertyId: 'p-amount' },
    });
    // Forme inconnue : barres ; date : par mois par défaut.
    expect(out[2].view).toEqual({ type: 'chart', chart: 'bar' });
    expect(out[3].query.groupBy).toEqual({ propertyId: 'p-close', bucket: 'month', limit: 12 });
  });

  it('borne les listes et date la frise', () => {
    const out = readProposals(
      {
        widgets: [
          {
            type: 'list',
            title: 'Plus grosses',
            rows: { limit: 99, properties: ['p-amount', 'p-x', 'p-total'] },
            sort: { property: 'p-amount', direction: 'desc' },
          },
          { type: 'timeline', title: 'Clôtures', date: 'p-close' },
        ],
      },
      properties,
      'base',
      null,
    );
    expect(out[0].query).toMatchObject({
      rows: { limit: 20, propertyIds: ['p-amount'] },
      sorts: [{ propertyId: 'p-amount', direction: 'desc' }],
    });
    expect(out[1].view).toEqual({ type: 'timeline', propertyId: 'p-close' });
    expect(readProposals(null, properties, 'b', null)).toEqual([]);
    expect(readProposals({ widgets: 'x' }, properties, 'b', null)).toEqual([]);
  });
});
