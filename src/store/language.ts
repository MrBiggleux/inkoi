import { create } from 'zustand';
import { systemLanguage } from '@/bestiaire/i18n';
import { isLanguage, LANGUAGE_CODES, type Language } from '@/i18n/languages';

const LANGUAGE_KEY = 'ui.language';

// Moteur chargé à la demande : l'i18n (qui lit ce store) reste importable partout, y compris
// par les modules qui ne doivent pas attendre le moteur (exports, pièces jointes).
const engine = () => import('@/lib/backend').then((m) => m.backend);

interface LanguageState {
  /** Langue de l'interface ; au premier lancement, celle du système (sinon l'anglais). */
  language: Language;
  load: () => Promise<void>;
  setLanguage: (language: Language) => void;
}

export const useLanguageStore = create<LanguageState>((set) => ({
  language: systemLanguage(LANGUAGE_CODES, 'en'),
  async load() {
    const saved = await (await engine()).getSetting<unknown>(LANGUAGE_KEY);
    if (isLanguage(saved)) set({ language: saved });
  },
  setLanguage(language) {
    set({ language });
    void engine().then((backend) => backend.setSetting(LANGUAGE_KEY, language));
  },
}));
