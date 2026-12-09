import { uid } from '@/lib/id';
import { backend } from '@/lib/backend';
import { hasView } from '@/lib/pageKinds';
import type { PageKind } from '@/lib/types';

const KEY = 'templates.user';

/** Modèle enregistré par l'utilisateur à partir d'une de ses pages. */
export interface UserTemplate {
  id: string;
  name: string;
  description: string;
  icon: string | null;
  kind: PageKind;
  content: unknown;
  createdAt: string;
}

export async function listUserTemplates(): Promise<UserTemplate[]> {
  return (await backend.getSetting<UserTemplate[]>(KEY)) ?? [];
}

/**
 * Modèles que cette version sait créer : un modèle d'un type inconnu ou sans vue ici (enregistré
 * par une version plus récente, arrivé avec les réglages) reste gardé, mais n'est pas proposé.
 */
export async function listUsableTemplates(): Promise<UserTemplate[]> {
  return (await listUserTemplates()).filter((template) => hasView(template.kind));
}

export async function saveUserTemplate(
  template: Omit<UserTemplate, 'id' | 'createdAt'>,
): Promise<void> {
  const all = await listUserTemplates();
  await backend.setSetting(KEY, [
    ...all,
    { ...template, id: uid(), createdAt: new Date().toISOString() },
  ]);
}

export async function deleteUserTemplate(id: string): Promise<void> {
  await backend.setSetting(
    KEY,
    (await listUserTemplates()).filter((t) => t.id !== id),
  );
}
