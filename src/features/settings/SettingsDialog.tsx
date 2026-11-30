import {
  Archive,
  Bot,
  FileInput,
  FolderSync,
  Keyboard,
  Palette,
  Plug,
  Settings,
  SlidersHorizontal,
} from 'lucide-react';
import { PersonalActionsSettings } from '@/features/ai/PersonalActionsSettings';
import { ToolLog } from '@/features/ai/ToolBits';
import { AnimatePresence, motion } from 'motion/react';
import { holdFocus } from '@/app/focus';
import { Modal } from '@/bestiaire/Modal';
import { AiSettings } from '@/features/ai/AiSettings';
import { McpServerSettings } from '@/features/ai/McpServerSettings';
import { ConnectorsSettings } from '@/features/connectors/ConnectorsSettings';
import { SyncSettings } from '@/features/sync/SyncSettings';
import { ThemeEditor } from '@/features/theme/ThemeEditor';
import { useT } from '@/i18n';
import { useUiStore, type SettingsTab } from '@/store/ui';
import { DataSettings } from './DataSettings';
import { GeneralSettings } from './GeneralSettings';
import { ImportsSettings } from './ImportsSettings';
import { ShortcutsSettings } from './ShortcutsSettings';
import './settings.css';

/** Sections, dans l'ordre ; leur nom est `settings.sections.<id>`. */
const SECTIONS: { id: SettingsTab; icon: typeof Palette }[] = [
  { id: 'general', icon: SlidersHorizontal },
  { id: 'shortcuts', icon: Keyboard },
  { id: 'appearance', icon: Palette },
  { id: 'ai', icon: Bot },
  { id: 'connectors', icon: Plug },
  { id: 'sync', icon: FolderSync },
  { id: 'imports', icon: FileInput },
  { id: 'data', icon: Archive },
];

/**
 * Réglages dans une fenêtre modale redimensionnable, comme Gitsune et Loginu : sections à
 * gauche, contenu à droite. La taille et la dernière section sont gardées.
 *
 * Astuce React : les sélecteurs Zustand étroits (`useUiStore((s) => s.settingsOpen)`) ne
 * redessinent la fenêtre que si ce champ change, pas à chaque modification du store.
 */
export function SettingsDialog() {
  const t = useT();
  const open = useUiStore((s) => s.settingsOpen);
  const section = useUiStore((s) => s.settingsTab);
  const openSettings = useUiStore((s) => s.openSettings);
  const closeSettings = useUiStore((s) => s.closeSettings);
  // La page a pu être rechargée derrière la fenêtre (page allégée, archive importée) : l'élément
  // qui avait le focus à l'ouverture n'existe plus, et la fenêtre ne saurait pas à qui le rendre.
  // Le focus va alors à la page, jamais à `<body>` (docs/UI.md §4).
  const close = () => {
    closeSettings();
    holdFocus(null);
  };

  return (
    <Modal
      open={open}
      onClose={close}
      title={
        <span className="settings-title">
          <Settings size={17} aria-hidden /> {t('settings.title')}
        </span>
      }
      width={860}
      closeLabel={t('common.close')}
      className="settings-dialog"
      resizable="settings"
    >
      <div className="settings-layout">
        <nav className="settings-nav" aria-label={t('settings.sectionsLabel')}>
          {SECTIONS.map(({ id, icon: Icon }) => (
            <button
              key={id}
              type="button"
              className={`settings-nav-item${section === id ? ' active' : ''}`}
              aria-current={section === id ? 'page' : undefined}
              onClick={() => openSettings(id)}
            >
              {/* Astuce React : `layoutId` fait glisser le même élément d'un bouton à l'autre
                  (coupé par « réduire les animations », MotionConfig de App.tsx). */}
              {section === id && (
                <motion.span layoutId="settings-nav-pill" className="settings-nav-pill" />
              )}
              <Icon size={16} className="settings-nav-icon" aria-hidden />
              <span>{t(`settings.sections.${id}`)}</span>
            </button>
          ))}
        </nav>
        <div className="settings-content">
          {/* Astuce React : changer la `key` remonte le contenu, ce qui rejoue son entrée. */}
          <AnimatePresence mode="wait" initial={false}>
            <motion.div
              key={section}
              initial={{ opacity: 0, y: 6 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -4 }}
              transition={{ duration: 0.14 }}
            >
              {section === 'general' && <GeneralSettings />}
              {section === 'shortcuts' && <ShortcutsSettings />}
              {section === 'appearance' && <ThemeEditor />}
              {section === 'ai' && (
                <>
                  <AiSettings />
                  <PersonalActionsSettings />
                  <ToolLog />
                  <McpServerSettings />
                </>
              )}
              {section === 'connectors' && <ConnectorsSettings />}
              {section === 'sync' && <SyncSettings />}
              {section === 'imports' && <ImportsSettings />}
              {section === 'data' && <DataSettings />}
            </motion.div>
          </AnimatePresence>
        </div>
      </div>
    </Modal>
  );
}
