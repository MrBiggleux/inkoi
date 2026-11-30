import type { Editor } from '@tiptap/core';
import { useEditorState } from '@tiptap/react';
import { Baseline, ChevronDown } from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { ColorPicker } from '@/components/ColorPicker';
import { HIGHLIGHT, TEXT_COLORS, translucent } from '@/features/theme/contentColors';
import { useT } from '@/i18n';
import { keepInView } from '@/lib/keepInside';
import { textColorLabel } from './colorLabels';

/** Couleur proposée au premier choix d'une teinte personnalisée : le bleu de la palette. */
const DEFAULT_CUSTOM = TEXT_COLORS[5].color;

/** Teintes lisibles sur fond clair comme sombre ; le surlignage en reprend une version translucide. */
const PALETTE = TEXT_COLORS;

type Target = 'text' | 'highlight';

/** Couleur du texte et du surlignage, depuis la barre de mise en forme. */
export function TextColorMenu({ editor }: { editor: Editor }) {
  const t = useT();
  const [open, setOpen] = useState(false);
  const [custom, setCustom] = useState<Target | null>(null);
  const current = useEditorState({
    editor,
    selector: ({ editor }) => ({
      text: (editor.getAttributes('textStyle').color as string | undefined) ?? null,
      highlight: editor.isActive('highlight')
        ? ((editor.getAttributes('highlight').color as string | undefined) ?? HIGHLIGHT)
        : null,
    }),
  });

  // Le menu se referme quand la sélection change, pour ne pas réapparaître ouvert plus tard.
  useEffect(() => {
    const close = () => {
      setOpen(false);
      setCustom(null);
    };
    editor.on('selectionUpdate', close);
    return () => {
      editor.off('selectionUpdate', close);
    };
  }, [editor]);

  // Échap ferme le menu où que soit le focus (sous macOS, Tab saute les boutons et peut l'avoir
  // emmené hors du menu), et rend le focus au texte, sélection gardée. Comme `Popover`.
  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      event.stopPropagation();
      setOpen(false);
      setCustom(null);
      editor.commands.focus();
    };
    document.addEventListener('keydown', onKey, true);
    return () => document.removeEventListener('keydown', onKey, true);
  }, [open, editor]);

  // Près d'un bord (barre de la sélection sur deux rangées, écran étroit), le menu reste dans la
  // fenêtre : décalé en largeur, ouvert au-dessus s'il n'a pas la place dessous.
  const popover = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (open) keepInView(popover.current);
  }, [open, custom]);

  // Pas de focus() ici : il volerait le focus au sélecteur pendant qu'on fait glisser une teinte.
  const apply = (target: Target, color: string | null) => {
    const chain = editor.chain();
    if (target === 'text') (color ? chain.setColor(color) : chain.unsetColor()).run();
    else (color ? chain.setHighlight({ color }) : chain.unsetHighlight()).run();
  };

  const swatch = (target: Target, name: string, color: string | null) => {
    const value = target === 'highlight' && color ? translucent(color) : color;
    const active = current[target] === value;
    return (
      <button
        key={name}
        className={`tc-swatch${active ? ' active' : ''}`}
        title={name}
        aria-label={t(
          target === 'text' ? 'editor.colors.textNamed' : 'editor.colors.highlightNamed',
          {
            color: name.toLowerCase(),
          },
        )}
        style={
          target === 'text' ? { color: color ?? undefined } : { background: value ?? undefined }
        }
        // Garde la sélection de l'éditeur intacte.
        onMouseDown={(e) => e.preventDefault()}
        onClick={() => apply(target, value)}
      >
        A
      </button>
    );
  };

  return (
    <div className="tc-menu">
      <button
        type="button"
        className="tc-trigger"
        title={t('editor.colors.menu')}
        aria-label={t('editor.colors.menu')}
        aria-expanded={open}
        onClick={() => setOpen((o) => !o)}
      >
        <span className="tc-letter" style={{ background: current.highlight ?? undefined }}>
          <Baseline size={15} aria-hidden style={{ color: current.text ?? undefined }} />
        </span>
        <ChevronDown size={11} aria-hidden />
      </button>
      <AnimatePresence>
        {open && (
          <motion.div
            ref={popover}
            className="tc-popover"
            initial={{ opacity: 0, y: 6 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: 6 }}
          >
            <p className="tc-label">{t('editor.colors.text')}</p>
            <div className="tc-grid">
              {swatch('text', t('editor.colors.default'), null)}
              {PALETTE.map((p) => swatch('text', textColorLabel(p.id), p.color))}
            </div>
            <p className="tc-label">{t('editor.colors.highlight')}</p>
            <div className="tc-grid">
              {swatch('highlight', t('editor.colors.none'), null)}
              {PALETTE.map((p) => swatch('highlight', textColorLabel(p.id), p.color))}
            </div>
            <p className="tc-label">{t('editor.colors.custom')}</p>
            <div className="tc-custom-tabs">
              {(['text', 'highlight'] as const).map((target) => (
                <button
                  key={target}
                  className={custom === target ? 'active' : ''}
                  onClick={() => setCustom((c) => (c === target ? null : target))}
                >
                  {t(
                    target === 'text'
                      ? 'editor.colors.customText'
                      : 'editor.colors.customHighlight',
                  )}
                </button>
              ))}
            </div>
            {custom && (
              <ColorPicker
                key={custom}
                value={
                  current[custom] ??
                  (custom === 'text' ? DEFAULT_CUSTOM : translucent(DEFAULT_CUSTOM))
                }
                alpha={custom === 'highlight'}
                swatches={PALETTE.map((p) => (custom === 'text' ? p.color : translucent(p.color)))}
                onChange={(color) => apply(custom, color)}
              />
            )}
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
