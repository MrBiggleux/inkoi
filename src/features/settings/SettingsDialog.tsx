import { Archive, Bot, FolderSync, Palette, Plug, Settings } from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import { Modal } from '@/bestiaire/Modal';
import { AiSettings } from '@/features/ai/AiSettings';
import { ConnectorsSettings } from '@/features/connectors/ConnectorsSettings';
import { SyncSettings } from '@/features/sync/SyncSettings';
import { ThemeEditor } from '@/features/theme/ThemeEditor';
import { useUiStore, type SettingsTab } from '@/store/ui';
import { DataSettings } from './DataSettings';
import './settings.css';

const SECTIONS: { id: SettingsTab; label: string; icon: typeof Palette }[] = [
  { id: 'appearance', label: 'Apparence', icon: Palette },
  { id: 'ai', label: 'Intelligence artificielle', icon: Bot },
  { id: 'connectors', label: 'Connecteurs', icon: Plug },
  { id: 'sync', label: 'Synchronisation', icon: FolderSync },
  { id: 'data', label: 'Données', icon: Archive },
];

/**
 * Réglages dans une fenêtre modale redimensionnable, comme Gitsune et Loginu : sections à
 * gauche, contenu à droite. La taille et la dernière section sont gardées.
 *
 * Astuce React : les sélecteurs Zustand étroits (`useUiStore((s) => s.settingsOpen)`) ne
 * redessinent la fenêtre que si ce champ change, pas à chaque modification du store.
 */
export function SettingsDialog() {
  const open = useUiStore((s) => s.settingsOpen);
  const section = useUiStore((s) => s.settingsTab);
  const openSettings = useUiStore((s) => s.openSettings);
  const closeSettings = useUiStore((s) => s.closeSettings);

  return (
    <Modal
      open={open}
      onClose={closeSettings}
      title={
        <span className="settings-title">
          <Settings size={17} aria-hidden /> Réglages
        </span>
      }
      width={860}
      className="settings-dialog"
      resizable="settings"
    >
      <div className="settings-layout">
        <nav className="settings-nav" aria-label="Sections des réglages">
          {SECTIONS.map(({ id, label, icon: Icon }) => (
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
              <span>{label}</span>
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
              {section === 'appearance' && <ThemeEditor />}
              {section === 'ai' && <AiSettings />}
              {section === 'connectors' && <ConnectorsSettings />}
              {section === 'sync' && <SyncSettings />}
              {section === 'data' && <DataSettings />}
            </motion.div>
          </AnimatePresence>
        </div>
      </div>
    </Modal>
  );
}
