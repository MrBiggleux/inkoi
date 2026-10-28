import { uid } from '@/lib/id';
import { backend } from '@/lib/backend';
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
