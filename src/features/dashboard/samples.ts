import type { TemplatePage } from '@/features/templates/builders';
import { t } from '@/i18n';
import { backend } from '@/lib/backend';
import { addWidget, readDashboard, type DashboardContent } from './model';

/**
 * Tableau de bord de la démo (C6.1) : une note posée à la création ; les widgets qui comptent les
 * contacts (base « Contacts » des exemples) sont ajoutés ensuite par `linkDemoDashboard`, une fois
 * la base créée et ses identifiants connus.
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
  const status = base.properties?.find((p) => p.name === t('samples.crm.props.status'));
  const count = (title: string, value?: string) => ({
    title,
    w: 3,
    h: 2,
    view: { type: 'count' },
    query: {
      source: 'database' as const,
      pageId: crm.id,
      filters: value && status ? [{ propertyId: status.id, operator: 'equals', value }] : undefined,
    },
  });
  let content: DashboardContent = readDashboard((await backend.getPage(dashboard.id)).content);
  for (const widget of [
    count(t('samples.demo.dashboard.contacts')),
    count(t('samples.demo.dashboard.clients'), t('samples.crm.statuses.client')),
    count(t('samples.demo.dashboard.talking'), t('samples.crm.statuses.talking')),
  ])
    content = addWidget(content, widget);
  await backend.updatePage(dashboard.id, { content });
}
