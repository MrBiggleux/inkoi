import { describe, expect, it } from 'vitest';
import type { Property } from '@/features/database/model';
import { t } from '@/i18n';
import {
  chartCaption,
  chartWidget,
  defaultChart,
  EMPTY_CHART,
  readChart,
  widgetChart,
} from './embed';
import { errorKey } from './format';

const prop = (id: string, type: string) => ({ id, name: id, type }) as unknown as Property;

describe('graphique d’une base dans un document (#21)', () => {
  it('compte les lignes par la première liste de choix, sinon par mois', () => {
    const props = [prop('nom', 'title'), prop('calc', 'formula'), prop('jour', 'date')];
    expect(defaultChart('b', props)).toMatchObject({ groupBy: 'jour', bucket: 'month' });
    expect(defaultChart('b', [...props, prop('statut', 'select')])).toMatchObject({
      pageId: 'b',
      op: 'count',
      groupBy: 'statut',
      bucket: null,
    });
    expect(defaultChart('b', props.slice(0, 2)).groupBy).toBeNull();
  });

  it('passe par la fenêtre d’un widget sans rien perdre', () => {
    const attrs = readChart({
      pageId: 'b',
      viewId: 'v',
      title: 'Budget',
      chart: 'line',
      op: 'sum',
      propertyId: 'prix',
      groupBy: 'jour',
      bucket: 'week',
    });
    expect(widgetChart(chartWidget(attrs)!)).toEqual(attrs);
    expect(chartWidget(EMPTY_CHART)).toBeNull();
  });

  it('remplace les valeurs inconnues d’un document importé', () => {
    expect(readChart({ pageId: 3, chart: 'nuage', op: 'mediane', bucket: 'siècle' })).toEqual(
      EMPTY_CHART,
    );
  });

  it('dit ce qu’il montre quand il n’a pas de titre', () => {
    const result = { id: 'c', grouped: { id: 's', name: 'Statut', kind: 'select' } } as never;
    expect(chartCaption(EMPTY_CHART, result, t)).toBe('Nombre de lignes par « Statut »');
    expect(chartCaption({ ...EMPTY_CHART, title: 'Suivi' }, result, t)).toBe('Suivi');
  });

  it('un compte ne porte pas de propriété, une relation ne regroupe rien', () => {
    const attrs = readChart({ pageId: 'b', op: 'count', propertyId: 'prix', groupBy: 's' });
    expect(chartWidget(attrs)!.query!.aggregate).toEqual({ op: 'count', propertyId: null });
    const props = [prop('lien', 'relation'), prop('total', 'rollup'), prop('lieu', 'text')];
    expect(defaultChart('b', props).groupBy).toBe('lieu');
  });

  it('une erreur inconnue du cœur garde un message', () => {
    expect(errorKey('pageNotFound')).not.toBe('dashboard.errors.failed');
    expect(errorKey('nouvelleErreur')).toBe('dashboard.errors.failed');
    expect(errorKey('toString')).toBe('dashboard.errors.failed');
  });
});
