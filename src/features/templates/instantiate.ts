import { backend } from '@/lib/backend';
import type { Page } from '@/lib/types';
import { useWorkspace } from '@/store/workspace';
import type { TemplatePage } from './builders';

/** Crée la page d'un modèle et ses sous-pages, puis ouvre la page principale. */
export async function instantiate(
  template: TemplatePage,
  parentId: string | null = null,
): Promise<Page> {
  const { create } = useWorkspace.getState();
  const page = await create(template.kind, parentId, {
    title: template.title,
    icon: template.icon ?? null,
    content: template.content,
    cover: template.cover,
  });
  await describe(page.id, template);
  for (const child of template.children ?? []) await createTree(child, page.id);
  if (template.children?.length) {
    // Les sous-pages ont été créées sans passer par le store : on recharge l'arborescence.
    useWorkspace.setState({ pages: await backend.listPages() });
  }
  return page;
}

/** Création directe en base, sans passer par le store ni ouvrir chaque page. */
export async function createTree(template: TemplatePage, parentId: string | null): Promise<void> {
  let page = await backend.createPage({
    kind: template.kind,
    parentId,
    title: template.title,
    icon: template.icon ?? null,
  });
  if (template.content !== undefined || template.cover) {
    page = await backend.updatePage(page.id, {
      ...(template.content !== undefined && { content: template.content }),
      ...(template.cover && { cover: template.cover }),
    });
  }
  await describe(page.id, template);
  for (const child of template.children ?? []) await createTree(child, page.id);
}

/** Description d'une page de modèle (#287), rangée dans ses métadonnées. */
async function describe(pageId: string, template: TemplatePage) {
  if (template.description)
    await backend.updatePageMeta(pageId, {
      description: { text: template.description, hidden: false },
    });
}
