import { shortcutText } from '@/lib/shortcuts';
import { Select } from '@/bestiaire/Select';
import { BookOpen, CircleHelp } from 'lucide-react';
import { useEffect, useState } from 'react';
import { ShortcutList } from '@/components/ShortcutList';
import { Setting, Switch } from '@/components/ui';
import { UpdateSettings } from '@/features/updates/UpdateSettings';
import { CommandSettings } from './CommandSettings';
import { SpellSettings } from './SpellSettings';
import { describeError, LANGUAGES, useT, type Language } from '@/i18n';
import { backend } from '@/lib/backend';
import type { BackgroundSettings as Background } from '@/lib/tasks';
import { toast } from '@/store/toasts';
import { useDevTools } from '@/store/devtools';
import { useHelp } from '@/store/help';
import { useHome } from '@/store/home';
import { useLanguageStore } from '@/store/language';
import { useOnboarding } from '@/store/onboarding';

const LANGUAGE_OPTIONS = LANGUAGES.map(({ code, name, flag: Flag }) => ({
  value: code,
  label: name,
  icon: <Flag className="language-flag" />,
}));

/**
 * Réglages généraux : langue de l'interface (dates et nombres compris), accueil au démarrage
 * (#88), aide et nouveautés après
 * une mise à jour (#74), liste des raccourcis clavier.
 *
 * Astuce React : `useT()` abonne le composant à la langue ; choisir une autre langue le
 * redessine aussitôt, déjà traduit, sans recharger la page.
 */
export function GeneralSettings() {
  const t = useT();
  const language = useLanguageStore((s) => s.language);
  const setLanguage = useLanguageStore((s) => s.setLanguage);
  const whatsNew = useOnboarding((s) => s.releaseNotes);
  const onboardingLoaded = useOnboarding((s) => s.loaded);
  // Réglage lu au démarrage (`greet`) ; en secours si les réglages s'ouvrent avant.
  useEffect(() => {
    if (!onboardingLoaded) void useOnboarding.getState().load();
  }, [onboardingLoaded]);
  const homeAtStartup = useHome((s) => s.startup);
  const inkLatency = useDevTools((s) => s.inkLatency);
  const showHelp = (topic?: 'releases') => useHelp.getState().show(topic);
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
      <Setting title={t('home.settings.startup')} desc={t('home.settings.startupHint')}>
        <Switch
          on={homeAtStartup}
          label={t('home.settings.startup')}
          onChange={(on) => useHome.getState().setStartup(on)}
        />
      </Setting>
      <SpellSettings />
      <CommandSettings />
      <h3>{t('settings.general.help')}</h3>
      <p className="hint">{t('settings.general.helpHint')}</p>
      <div className="help-buttons">
        <button type="button" className="btn" onClick={() => showHelp()}>
          <CircleHelp size={14} aria-hidden /> {t('settings.general.openHelp')}
        </button>
        <button type="button" className="btn" onClick={() => showHelp('releases')}>
          <BookOpen size={14} aria-hidden /> {t('settings.general.openReleases')}
        </button>
      </div>
      <Setting title={t('settings.general.whatsNew')} desc={t('settings.general.whatsNewHint')}>
        <Switch
          on={whatsNew}
          label={t('settings.general.whatsNew')}
          onChange={(on) => useOnboarding.getState().setReleaseNotes(on)}
        />
      </Setting>
      <UpdateSettings />
      <BackgroundSettings />
      <h3>{t('settings.general.developer')}</h3>
      <Setting title={t('settings.general.inkLatency')} desc={t('settings.general.inkLatencyHint')}>
        <Switch
          on={inkLatency}
          label={t('settings.general.inkLatency')}
          onChange={(on) => useDevTools.getState().setInkLatency(on)}
        />
      </Setting>
      <h3>{t('shortcuts.title')}</h3>
      <p className="hint">{t('shortcuts.hint')}</p>
      <ShortcutList />
    </div>
  );
}

/**
 * Arrière-plan (#98) : zone de notification (rappels fenêtre fermée) et lancement avec la session.
 * Réglages tenus par le cœur ; absents du moteur de démonstration.
 */
function BackgroundSettings() {
  const t = useT();
  // `undefined` : en lecture ; `null` : indisponible (démonstration).
  const [settings, setSettings] = useState<Background | null | undefined>(undefined);
  useEffect(() => {
    let cancelled = false;
    backend.backgroundSettings().then(
      (s) => !cancelled && setSettings(s),
      () => !cancelled && setSettings(null),
    );
    return () => {
      cancelled = true;
    };
  }, []);
  const change = (patch: Partial<Background>) => {
    if (settings) setSettings({ ...settings, ...patch });
    backend.setBackgroundSettings(patch).then(setSettings, (error: unknown) => {
      toast(describeError(error), 'error');
      void backend.backgroundSettings().then(setSettings);
    });
  };
  if (settings === undefined) return null;
  return (
    <>
      <h3>{t('settings.general.background')}</h3>
      {settings === null && <p className="hint">{t('settings.general.backgroundDemo')}</p>}
      <Setting title={t('settings.general.tray')} desc={t('settings.general.trayHint')}>
        <Switch
          on={settings?.tray ?? false}
          disabled={!settings}
          label={t('settings.general.tray')}
          onChange={(tray) => change({ tray })}
        />
      </Setting>
      <Setting title={t('settings.general.autostart')} desc={t('settings.general.autostartHint')}>
        <Switch
          on={settings?.autostart ?? false}
          disabled={!settings}
          label={t('settings.general.autostart')}
          onChange={(autostart) => change({ autostart })}
        />
      </Setting>
      {/* Note rapide (#298) : raccourci global, désactivé par défaut. */}
      <Setting
        title={t('settings.general.quickNoteShortcut')}
        desc={t('settings.general.quickNoteShortcutHint', {
          shortcut: shortcutText('quickNote', t),
        })}
      >
        <Switch
          on={settings?.quickNoteShortcut ?? false}
          disabled={!settings}
          label={t('settings.general.quickNoteShortcut')}
          onChange={(quickNoteShortcut) => change({ quickNoteShortcut })}
        />
      </Setting>
    </>
  );
}
