import type { Editor } from '@tiptap/core';
import { CaseSensitive } from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { MenuItem, MenuList } from '@/components/ui';
import { useT } from '@/i18n';
import { keepInView } from '@/lib/keepInside';
import { shortcutText } from '@/lib/shortcuts';
import { TEXT_CASES } from './textCase';

/**
 * Bouton « Aa » : changer la casse de la sélection (comme une phrase, minuscules, MAJUSCULES,
 * Chaque Mot En Capitale). Même modèle que le menu de couleurs : menu ouvert sous le bouton,
 * dans la barre qui le porte, gardé dans l'écran ; les entrées se parcourent aux flèches
 * (`MenuList`), Échap ferme et rend le texte. Chaque entrée s'écrit dans sa propre casse.
 */
export function TextCaseMenu({ editor, className = '' }: { editor: Editor; className?: string }) {
  const t = useT();
  const [open, setOpen] = useState(false);
  const popover = useRef<HTMLDivElement>(null);

  // Refermé quand la sélection change, pour ne pas réapparaître ouvert plus tard.
  useEffect(() => {
    const close = () => setOpen(false);
    editor.on('selectionUpdate', close);
    return () => {
      editor.off('selectionUpdate', close);
    };
  }, [editor]);

  // Échap ferme le menu où que soit le focus, et rend le texte (comme le menu de couleurs).
  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      event.stopPropagation();
      setOpen(false);
      editor.commands.focus();
    };
    document.addEventListener('keydown', onKey, true);
    return () => document.removeEventListener('keydown', onKey, true);
  }, [open, editor]);

  useLayoutEffect(() => {
    if (open) keepInView(popover.current);
  }, [open]);

  const label = t('editor.format.textCase.menu');
  return (
    <div className="case-menu">
      <button
        type="button"
        className={className}
        title={t('common.withShortcut', { label, keys: shortcutText('changeCase', t) })}
        aria-label={label}
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen((o) => !o)}
      >
        <CaseSensitive size={16} aria-hidden />
      </button>
      <AnimatePresence>
        {open && (
          <motion.div
            ref={popover}
            className="case-popover"
            initial={{ opacity: 0, y: 6 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: 6 }}
          >
            <MenuList
              label={label}
              onClose={() => {
                setOpen(false);
                editor.commands.focus();
              }}
            >
              {TEXT_CASES.map((mode) => (
                <MenuItem
                  key={mode}
                  label={t(`editor.format.textCase.${mode}`)}
                  onClick={() => {
                    setOpen(false);
                    editor.chain().focus().setTextCase(mode).run();
                  }}
                />
              ))}
            </MenuList>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
