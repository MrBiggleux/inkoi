import type { Editor } from '@tiptap/core';
import { useEditorState } from '@tiptap/react';
import { Baseline, ChevronDown } from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { HIGHLIGHT, TEXT_COLORS, translucent } from '@/features/theme/contentColors';
import { readGradient, solidOfGradient } from '@/features/theme/gradients';
import { useT } from '@/i18n';
import { keepInView } from '@/lib/keepInside';
import { textColorLabel } from './colorLabels';
import { setTextPaint, textPaintOf } from './paint';
import { PaintRow } from './PaintPicker';

/** Teintes lisibles sur fond clair comme sombre ; le surlignage en reprend une version translucide. */
const PALETTE = TEXT_COLORS;

type Target = 'text' | 'highlight';

/** Haut de la première ligne sélectionnée, à l'écran. */
function lineTop(editor: Editor): number {
  try {
    return editor.view.coordsAtPos(editor.state.selection.from).top;
  } catch {
    // Position pas (encore) rendue : rien à éviter.
    return 0;
  }
}

/** Couleur du texte et du surlignage, depuis la barre de mise en forme. */
export function TextColorMenu({ editor }: { editor: Editor }) {
  const t = useT();
  const [open, setOpen] = useState(false);
  const current = useEditorState({
    editor,
    selector: ({ editor }) => ({
      text: textPaintOf(editor, 'text'),
      highlight: editor.isActive('highlight')
        ? (textPaintOf(editor, 'highlight') ?? HIGHLIGHT)
        : null,
    }),
  });

  // Le menu se referme quand la sélection change, pour ne pas réapparaître ouvert plus tard.
  useEffect(() => {
    const close = () => setOpen(false);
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
      // Un sélecteur ouvert dans le menu se ferme d'abord (`PaintRow`).
      if ((event.target as Element | null)?.closest?.('[data-own-escape]')) return;
      event.preventDefault();
      event.stopPropagation();
      setOpen(false);
      editor.commands.focus();
    };
    document.addEventListener('keydown', onKey, true);
    return () => document.removeEventListener('keydown', onKey, true);
  }, [open, editor]);

  // Près d'un bord (barre de la sélection sur deux rangées, écran étroit), le menu reste dans la
  // fenêtre : décalé en largeur, ouvert au-dessus s'il n'a pas la place dessous.
  const popover = useRef<HTMLDivElement>(null);
  // Sa hauteur suit la place restante (un sélecteur ouvert l'allonge) : il défile plutôt que de passer
  // sous la barre de titre ou hors de l'écran.
  const place = useCallback(() => {
    const el = popover.current;
    if (!el) return;
    el.style.maxHeight = '';
    keepInView(el);
    const ceiling = (el.closest('.main')?.getBoundingClientRect().top ?? 0) + 8;
    // Barre posée au-dessus du texte sélectionné : ouvert dessous, le menu couvrirait ce que l'on
    // colore. Il s'ouvre au-dessus d'elle dès qu'il y tient à peu près.
    const bar = el.closest('.selection-bar')?.getBoundingClientRect();
    if (bar && bar.top - ceiling > 320 && bar.top < lineTop(editor)) el.dataset.above = '';
    const { top, bottom, height } = el.getBoundingClientRect();
    const over = Math.max(ceiling - top, bottom - (window.innerHeight - 8));
    if (over > 0) el.style.maxHeight = `${Math.max(160, height - over)}px`;
  }, [editor]);
  useLayoutEffect(() => {
    if (open) place();
  }, [open, place]);

  const apply = (target: Target, color: string | null) =>
    setTextPaint(editor, target, color, { empty: 'caret' });
  /** Couleur unie de la sélection, pour le bouton : la première d'un dégradé. */
  const solid = (value: string | null) => {
    const gradient = readGradient(value);
    return gradient ? solidOfGradient(gradient) : (value ?? undefined);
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

  const row = (target: Target) => (
    <PaintRow
      editor={editor}
      target={target}
      value={current[target]}
      empty="caret"
      onToggle={place}
    />
  );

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
        <span className="tc-letter" style={{ background: solid(current.highlight) }}>
          <Baseline size={15} aria-hidden style={{ color: solid(current.text) }} />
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
            {row('text')}
            <p className="tc-label">{t('editor.colors.highlight')}</p>
            <div className="tc-grid">
              {swatch('highlight', t('editor.colors.none'), null)}
              {PALETTE.map((p) => swatch('highlight', textColorLabel(p.id), p.color))}
            </div>
            {row('highlight')}
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
