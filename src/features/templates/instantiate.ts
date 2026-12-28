import { backend } from '@/lib/backend';
import type { Page } from '@/lib/types';
import { useLibrary } from '@/store/library';
import { useWorkspace } from '@/store/workspace';
import { attachPage, readProject } from '@/features/project/model';
import type { TemplatePage } from './builders';

/** Crée la page d'un modèle et ses sous-pages, puis ouvre la page principale. */
export async function instantiate(
  template: TemplatePage,
  parentId: string | null = null,
  /** Espace de la page racine (E1.4) ; par défaut celui affiché. */
  spaceId?: string | null,
): Promise<Page> {
  const { create, open } = useWorkspace.getState();
  // Tableau blanc sans clés d'empilement (modèles du lot W1.8) : ses objets sont écrits par
  // `whiteboards_write` avant que la page ne s'ouvre, pour que la vue lise un tableau rempli.
  const stacked = unstackedBoard(template);
  const page = await create(
    template.kind,
    parentId,
    {
      title: template.title,
      icon: template.icon ?? null,
      content: stacked ? undefined : template.content,
      cover: template.cover,
    },
    { spaceId, open: !stacked },
  );
  if (stacked) {
    // Ouverte même si l'écriture échoue : la page existe, elle ne reste pas cachée dans l'arbre.
    // Elle est alors vide (l'écriture est tout ou rien), et l'erreur remonte à qui l'affiche.
    try {
      await backend.writeWhiteboard(page.id, stacked);
    } finally {
      open(page.id);
    }
  }
  await describe(page.id, template);
  // La page racine est ouverte : ses liens passent par le store, qui rafraîchit la vue.
  await createChildren(page, template, (content) =>
    useWorkspace.getState().updateContent(page.id, content),
  );
  if (template.children?.length) {
    // Les sous-pages ont été créées sans passer par le store : on recharge l'arborescence.
    useWorkspace.setState({ pages: await backend.listPages() });
  }
  return page;
}

/** Création directe en base, sans passer par le store ni ouvrir chaque page. */
export async function createTree(template: TemplatePage, parentId: string | null): Promise<string> {
  let page: Page = await backend.createPage({
    kind: template.kind,
    parentId,
    title: template.title,
    icon: template.icon ?? null,
  });
  // Tableau blanc dont les objets n'ont pas de clé d'empilement (converti d'un diagramme en mode
  // tableau, ADR 0023 § 5) : ils sont écrits par `whiteboards_write`, dans l'ordre de la liste,
  // et le cœur leur donne leurs clés (ADR 0006). Écrit tel quel par `pages_update`, il n'aurait
  // aucun ordre d'empilement.
  const stacked = unstackedBoard(template);
  if (stacked) await backend.writeWhiteboard(page.id, stacked);
  const content = stacked ? undefined : template.content;
  if (content !== undefined || template.cover) {
    page = await backend.updatePage(page.id, {
      ...(content !== undefined && { content }),
      ...(template.cover && { cover: template.cover }),
    });
  }
  await describe(page.id, template);
  await createChildren(page, template);
  return page.id;
}

/**
 * Les objets d'un tableau blanc de modèle à écrire un par un, si l'un d'eux n'a pas de clé `z` ;
 * `null` : le contenu porte son empilement (ou n'est pas un tableau) et s'écrit en entier.
 */
function unstackedBoard(template: TemplatePage): { items: unknown[]; background?: string } | null {
  const content = template.content as { items?: unknown; background?: unknown } | null | undefined;
  if (template.kind !== 'whiteboard' || !content || !Array.isArray(content.items)) return null;
  const keyed = (item: unknown) =>
    !!item && typeof item === 'object' && typeof (item as { z?: unknown }).z === 'string';
  if (content.items.every(keyed)) return null;
  return {
    items: content.items,
    ...(typeof content.background === 'string' && { background: content.background }),
  };
}

/**
 * Sous-pages d'un modèle. Sous un projet (C2.4), celles qui déclarent un rôle (`projectRole`) y
 * sont rattachées avec ce rôle : une carte mentale rangée dans « Idées » plutôt que dans
 * « Diagrammes ».
 */
async function createChildren(
  page: Page,
  template: TemplatePage,
  save: (content: unknown) => Promise<unknown> = (content) =>
    backend.updatePage(page.id, { content }),
) {
  let project = template.kind === 'project' ? readProject(page.content) : null;
  let linked = false;
  for (const child of template.children ?? []) {
    const id = await createTree(child, page.id);
    if (project && child.projectRole) {
      project = attachPage(project, id, child.projectRole);
      linked = true;
    }
  }
  if (project && linked) await save(project);
}

/** Description (#287), étiquettes et apparence d'une page de modèle, rangées dans ses métadonnées. */
async function describe(pageId: string, template: TemplatePage) {
  if (!template.description && !template.appearance && !template.tags?.length) return;
  // Connues tout de suite de la bibliothèque : la page du jour ajoute sa date à cette apparence
  // (#110), sans l'écraser (#117).
  const meta = await backend.updatePageMeta(pageId, {
    ...(template.description && {
      description: { text: template.description, hidden: false },
    }),
    ...(template.appearance && { appearance: template.appearance }),
    ...(template.tags?.length && { tags: template.tags }),
  });
  useLibrary.setState((s) => ({ metas: new Map(s.metas).set(pageId, meta) }));
}
