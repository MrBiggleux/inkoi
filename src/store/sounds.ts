import { create } from 'zustand';
import { backend } from '@/lib/backend';
import { synthesize, type SoundKind } from '@/lib/sounds';
import { useWorkspace } from './workspace';

/** Réglage `ui.sounds` (liste blanche de `src-tauri/src/settings_access.rs`). */
const KEY = 'ui.sounds';

interface SoundsState {
  /** Sons discrets (case cochée, page ouverte, page déposée) : désactivés par défaut. */
  enabled: boolean;
  load: () => Promise<void>;
  setEnabled: (enabled: boolean) => void;
}

export const useSounds = create<SoundsState>((set) => ({
  enabled: false,
  async load() {
    set({ enabled: (await backend.getSetting<boolean>(KEY)) === true });
  },
  setEnabled(enabled) {
    set({ enabled });
    void backend.setSetting(KEY, enabled);
    // Un aperçu à l'activation : on entend ce que l'on vient de choisir.
    if (enabled) synthesize('check');
  },
}));

/** Joue un son si l'utilisateur les a activés (#83). */
export function playSound(kind: SoundKind) {
  if (useSounds.getState().enabled) synthesize(kind);
}

/**
 * Sons de l'interface : une case cochée (tâches d'un document, du panneau Tâches, d'une base)
 * et l'ouverture d'une autre page. Un seul écouteur pour toute l'application, plutôt qu'un
 * appel dans chaque composant ; renvoie l'arrêt.
 */
export function startInterfaceSounds(): () => void {
  const onChange = (event: Event) => {
    const input = event.target;
    if (input instanceof HTMLInputElement && input.type === 'checkbox' && input.checked)
      playSound('check');
  };
  document.addEventListener('change', onChange, true);
  const stopPages = useWorkspace.subscribe((state, previous) => {
    if (state.currentId && state.currentId !== previous.currentId && previous.currentId)
      playSound('page');
  });
  return () => {
    document.removeEventListener('change', onChange, true);
    stopPages();
  };
}
