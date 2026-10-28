import { Bot, FolderSync, Palette, Plug, X } from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import { AiSettings } from '@/features/ai/AiSettings';
import { ConnectorsSettings } from '@/features/connectors/ConnectorsSettings';
import { SyncSettings } from '@/features/sync/SyncSettings';
import { ThemeEditor } from '@/features/theme/ThemeEditor';
import { useUiStore, type SettingsTab } from '@/store/ui';

const TABS: { id: SettingsTab; label: string; icon: typeof Palette }[] = [
  { id: 'appearance', label: 'Apparence', icon: Palette },
  { id: 'sync', label: 'Synchronisation', icon: FolderSync },
  { id: 'ai', label: 'Intelligence artificielle', icon: Bot },
  { id: 'connectors', label: 'Connecteurs', icon: Plug },
];

/** Réglages dans un tiroir latéral : la page reste visible pour juger des changements d'apparence. */
export function SettingsDrawer() {
  const { settingsTab, openSettings, closeSettings } = useUiStore();

  return (
    <AnimatePresence>
      {settingsTab && (
        <>
          <motion.div
            className="drawer-backdrop"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            onClick={closeSettings}
          />
          <motion.aside
            className="drawer"
            role="dialog"
            aria-label="Réglages"
            initial={{ x: 40, opacity: 0 }}
            animate={{ x: 0, opacity: 1 }}
            exit={{ x: 40, opacity: 0 }}
            onKeyDown={(e) => e.key === 'Escape' && closeSettings()}
          >
            <header className="drawer-head">
              <h2>Réglages</h2>
              <button className="icon-btn" onClick={closeSettings} aria-label="Fermer">
                <X size={16} />
              </button>
            </header>
            <nav className="drawer-tabs">
              {TABS.map(({ id, label, icon: Icon }) => (
                <button
                  key={id}
                  className={`drawer-tab${settingsTab === id ? ' active' : ''}`}
                  onClick={() => openSettings(id)}
                >
                  <Icon size={14} /> {label}
                </button>
              ))}
            </nav>
            <div className="drawer-body">
              {settingsTab === 'appearance' && <ThemeEditor />}
              {settingsTab === 'sync' && <SyncSettings />}
              {settingsTab === 'ai' && <AiSettings />}
              {settingsTab === 'connectors' && <ConnectorsSettings />}
            </div>
          </motion.aside>
        </>
      )}
    </AnimatePresence>
  );
}
