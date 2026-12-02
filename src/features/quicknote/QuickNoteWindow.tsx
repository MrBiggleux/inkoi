import { useEffect } from 'react';
import { useSystemContrast } from '@/features/theme/useSystemContrast';
import { backend } from '@/lib/backend';
import { useLanguageStore } from '@/store/language';
import { applyTheme, useThemeStore } from '@/store/theme';
import { QuickNote } from './QuickNote';

/**
 * Fenêtre de la note rapide (#298, `index.html#quick-note`) : seulement la note, dans la
 * langue et le thème de l'interface. Elle reste chargée, cachée entre deux notes.
 */
export default function QuickNoteWindow() {
  const theme = useThemeStore((s) => s.theme);
  const language = useLanguageStore((s) => s.language);
  const { high, forced } = useSystemContrast();

  useEffect(() => {
    void useLanguageStore.getState().load();
    // Thème : déjà posé et en cours de lecture avant le premier rendu (`app/firstPaint.ts`).
    // En échec, la relecture du prochain réaffichage réessaie.
    useThemeStore
      .getState()
      .loadOnce()
      .catch(() => {});
  }, []);
  useEffect(() => {
    document.documentElement.lang = language;
  }, [language]);
  useEffect(() => {
    applyTheme(theme, { high, forced });
  }, [theme, high, forced]);
  // Thème ou langue changés dans la fenêtre principale : relus à chaque réaffichage.
  useEffect(() => {
    const reload = () => {
      useThemeStore
        .getState()
        .load()
        .catch(() => {});
      void useLanguageStore.getState().load();
    };
    window.addEventListener('focus', reload);
    return () => window.removeEventListener('focus', reload);
  }, []);

  return (
    <div className="quick-note-window">
      <QuickNote
        onClose={() => void backend.quickNoteHide()}
        onSaved={(page) => void backend.quickNoteSaved(page.id)}
      />
    </div>
  );
}
