import { uid } from '@/lib/id';
import { storage } from '@/lib/storage';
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
  return (await storage.getSetting<UserTemplate[]>(KEY)) ?? [];
}

export async function saveUserTemplate(
  template: Omit<UserTemplate, 'id' | 'createdAt'>,
): Promise<void> {
  const all = await listUserTemplates();
  await storage.setSetting(KEY, [
    ...all,
    { ...template, id: uid(), createdAt: new Date().toISOString() },
  ]);
}

export async function deleteUserTemplate(id: string): Promise<void> {
  await storage.setSetting(
    KEY,
    (await listUserTemplates()).filter((t) => t.id !== id),
  );
}
