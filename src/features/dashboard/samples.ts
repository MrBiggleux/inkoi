import type { TemplatePage } from '@/features/templates/builders';
import { t } from '@/i18n';
import { backend } from '@/lib/backend';
import { addWidget, readDashboard, type DashboardContent } from './model';

/**
 * Tableau de bord de la démo (C6.1, C6.2) : une note posée à la création ; les widgets qui lisent
 * les contacts (base « Contacts » des exemples) sont ajoutés ensuite par `linkDemoDashboard`, une
 * fois la base créée et ses identifiants connus.
 */
export function demoDashboard(): TemplatePage {
  return {
    kind: 'dashboard',
    title: t('samples.demo.dashboard.title'),
    icon: '📊',
    content: {
      widgets: [
        {
          id: 'demo-note',
          title: t('samples.demo.dashboard.noteTitle'),
          x: 0,
          y: 0,
          w: 6,
          h: 2,
          view: { type: 'note', text: t('samples.demo.dashboard.note') },
        },
      ],
    },
  };
}

export async function linkDemoDashboard(): Promise<void> {
  const pages = await backend.listPages();
  const dashboard = pages.find(
    (p) => p.kind === 'dashboard' && p.title === t('samples.demo.dashboard.title'),
  );
  const crm = pages.find((p) => p.kind === 'database' && p.title === t('samples.crm.title'));
  if (!dashboard || !crm) return;
  const base = (await backend.getPage(crm.id)).content as {
    properties?: { id: string; name: string }[];
  };
  const prop = (name: string) => base.properties?.find((p) => p.name === name)?.id;
  const status = prop(t('samples.crm.props.status'));
  const value = prop(t('samples.crm.props.value'));
  const company = prop(t('samples.crm.props.company'));
  const lastContact = prop(t('samples.crm.props.lastContact'));
  const query = (extra: Record<string, unknown> = {}) => ({
    source: 'database' as const,
    pageId: crm.id,
    ...extra,
  });
  const count = (title: string, option?: string) => ({
    title,
    w: 3,
    h: 2,
    view: { type: 'count' },
    query: query(
      option && status
        ? { filters: [{ propertyId: status, operator: 'equals', value: option }] }
        : {},
    ),
  });
  const metric = (title: string, op: 'sum' | 'avg') => ({
    title,
    w: 3,
    h: 2,
    view: { type: 'metric' },
    query: query({ aggregate: { op, propertyId: value } }),
  });
  const chart = (title: string, kind: 'bar' | 'donut', op: 'sum' | 'count') => ({
    title,
    w: 6,
    h: 3,
    view: { type: 'chart', chart: kind },
    query: query({
      aggregate: op === 'sum' ? { op, propertyId: value } : { op },
      groupBy: { propertyId: status, limit: 12 },
    }),
  });
  let content: DashboardContent = readDashboard((await backend.getPage(dashboard.id)).content);
  const widgets = [
    count(t('samples.demo.dashboard.contacts')),
    count(t('samples.demo.dashboard.clients'), t('samples.crm.statuses.client')),
    count(t('samples.demo.dashboard.talking'), t('samples.crm.statuses.talking')),
    metric(t('samples.demo.dashboard.pipeline'), 'sum'),
    metric(t('samples.demo.dashboard.average'), 'avg'),
    chart(t('samples.demo.dashboard.byStatus'), 'bar', 'sum'),
    chart(t('samples.demo.dashboard.split'), 'donut', 'count'),
    {
      title: t('samples.demo.dashboard.biggest'),
      w: 6,
      h: 3,
      view: { type: 'list' },
      query: query({
        sorts: [{ propertyId: value, direction: 'desc' }],
        rows: { limit: 5, propertyIds: [company, value].filter(Boolean) },
      }),
    },
    {
      title: t('samples.demo.dashboard.recent'),
      w: 6,
      h: 3,
      view: { type: 'timeline', propertyId: lastContact },
      query: query({
        sorts: [{ propertyId: lastContact, direction: 'asc' }],
        rows: { limit: 20, propertyIds: [lastContact] },
      }),
    },
  ];
  for (const widget of widgets) content = addWidget(content, widget as never);
  await backend.updatePage(dashboard.id, { content });
}
