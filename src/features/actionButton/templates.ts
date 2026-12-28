import { TEMPLATES } from '@/features/templates/catalog';
import type { TemplatePage } from '@/features/templates/builders';
import { listUsableTemplates } from '@/features/templates/userTemplates';
import type { PageKind } from '@/lib/types';
import { USER_TEMPLATE } from './model';

/** Modèle proposé par un bouton : personnel ou du catalogue. */
export interface ButtonTemplate {
  id: string;
  name: string;
  icon: string | null;
  kind: PageKind;
  mine: boolean;
  build: () => TemplatePage;
}

/** Les modèles de l'utilisateur d'abord, puis le catalogue. */
export async function buttonTemplates(): Promise<ButtonTemplate[]> {
  const mine = await listUsableTemplates();
  return [
    ...mine.map((m) => ({
      id: USER_TEMPLATE + m.id,
      name: m.name,
      icon: m.icon,
      kind: m.kind,
      mine: true,
      build: () => ({ kind: m.kind, title: m.name, icon: m.icon ?? undefined, content: m.content }),
    })),
    ...TEMPLATES.map((m) => ({
      id: m.id,
      name: m.name,
      icon: m.icon,
      kind: m.kind,
      mine: false,
      build: m.build,
    })),
  ];
}

/** Un document sans sous-page tient sous le bouton ; tout le reste demande une sous-page. */
export const fitsHere = (page: TemplatePage) => page.kind === 'document' && !page.children?.length;
