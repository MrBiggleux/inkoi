import { Select } from '@/bestiaire/Select';
import { ShortcutList } from '@/components/ShortcutList';
import { LANGUAGES, useT, type Language } from '@/i18n';
import { useLanguageStore } from '@/store/language';

const LANGUAGE_OPTIONS = LANGUAGES.map(({ code, name, flag: Flag }) => ({
  value: code,
  label: name,
  icon: <Flag className="language-flag" />,
}));

/**
 * Réglages généraux : langue de l'interface (dates et nombres compris) et liste des raccourcis
 * clavier.
 *
 * Astuce React : `useT()` abonne le composant à la langue ; choisir une autre langue le
 * redessine aussitôt, déjà traduit, sans recharger la page.
 */
export function GeneralSettings() {
  const t = useT();
  const language = useLanguageStore((s) => s.language);
  const setLanguage = useLanguageStore((s) => s.setLanguage);
  return (
    <div className="section general-settings">
      <h3>{t('settings.sections.general')}</h3>
      <label className="field">
        <span>{t('settings.general.language')}</span>
        <Select<Language>
          className="setting-select wide"
          aria-label={t('settings.general.language')}
          value={language}
          options={LANGUAGE_OPTIONS}
          onChange={setLanguage}
        />
      </label>
      <p className="hint">{t('settings.general.languageHint')}</p>
      <h3>{t('shortcuts.title')}</h3>
      <p className="hint">{t('shortcuts.hint')}</p>
      <ShortcutList />
    </div>
  );
}
