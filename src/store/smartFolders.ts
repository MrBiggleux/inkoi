import { useEffect, useMemo, useState } from 'react';
import { create } from 'zustand';
import {
  MAX_SMART_FOLDERS,
  needsText,
  readSmartFolders,
  smartFolderPages,
  type SmartFolder,
} from '@/features/smartFolders/model';
import { describeError } from '@/i18n';
import { backend } from '@/lib/backend';
import { uid } from '@/lib/id';
import type { PageSummary } from '@/lib/types';
import { useNow } from '@/lib/useNow';
import { useLibrary } from './library';
import { toast } from './toasts';
import { useWorkspace } from './workspace';

const KEY = 'ui.smartFolders';

interface SmartFoldersState {
  folders: SmartFolder[];
  loaded: boolean;
  load: () => Promise<void>;
  /** Ajoute (sans `id`) ou remplace un dossier ; renvoie son identifiant. */
  save: (folder: Omit<SmartFolder, 'id'> & { id?: string }) => string;
  remove: (id: string) => void;
  /** Fenêtre d'édition : un dossier existant, `'new'`, ou fermée. */
  editing: SmartFolder | 'new' | null;
  edit: (editing: SmartFolder | 'new' | null) => void;
}

/** Dossiers intelligents (#99), gardés dans le réglage `ui.smartFolders` (archive comprise). */
export const useSmartFolders = create<SmartFoldersState>((set, get) => {
  const persist = (folders: SmartFolder[]) => {
    set({ folders });
    backend
      .setSetting(KEY, folders)
      .catch((error: unknown) => toast(describeError(error), 'error'));
  };
  return {
    folders: [],
    loaded: false,
    editing: null,
    edit: (editing) => set({ editing }),
    async load() {
      const folders = readSmartFolders(await backend.getSetting<unknown>(KEY));
      set({ folders, loaded: true });
    },
    save(draft) {
      const id = draft.id ?? uid();
      const folder: SmartFolder = { ...draft, id, name: draft.name.trim().slice(0, 80) };
      const { folders } = get();
      persist(
        folders.some((f) => f.id === id)
          ? folders.map((f) => (f.id === id ? folder : f))
          : [...folders, folder].slice(0, MAX_SMART_FOLDERS),
      );
      return id;
    },
    remove(id) {
      persist(get().folders.filter((f) => f.id !== id));
      if (useLibrary.getState().smartFolder === id) useLibrary.getState().setSmartFolder(null);
    },
  };
});

/**
 * Pages d'un dossier intelligent, à jour dès qu'une page ou ses étiquettes changent : pages et
 * métadonnées sont lues dans leurs stores, et le texte est recherché de nouveau quand une page
 * est modifiée. `null` pendant la première recherche du texte.
 *
 * Astuce React : `stamp` est une simple chaîne dérivée du store (dates de modification) ; elle
 * sert de dépendance à l'effet de recherche sans le relancer à chaque rendu.
 */
export function useSmartFolderPages(folder: SmartFolder | undefined): PageSummary[] | null {
  const pages = useWorkspace((s) => s.pages);
  const stamp = useWorkspace((s) => s.pages.map((p) => p.updatedAt).join());
  const metas = useLibrary((s) => s.metas);
  const now = useNow();
  const text = folder && needsText(folder) ? folder.text.trim() : '';
  const [found, setFound] = useState<{ key: string; ids: Set<string> } | null>(null);
  const key = `${text}|${stamp}`;
  useEffect(() => {
    if (!text) return;
    let cancelled = false;
    // Une recherche par pause : une frappe ou un enregistrement en rafale n'en lance qu'une.
    const timer = window.setTimeout(() => {
      backend.searchPages(text, 500).then(
        (hits) => !cancelled && setFound({ key, ids: new Set(hits.map((h) => h.pageId)) }),
        () => !cancelled && setFound({ key, ids: new Set() }),
      );
    }, 200);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [text, key]);
  // Le texte cherché reste celui de la dernière réponse en attendant la suivante (pas de
  // clignotement pendant la frappe) ; seul le tout premier résultat se fait attendre.
  const ids = text ? (found?.ids ?? null) : null;
  return useMemo(() => {
    if (!folder) return [];
    if (text && !ids) return null;
    return smartFolderPages(folder, pages, metas, now, ids);
  }, [folder, text, ids, pages, metas, now]);
}
