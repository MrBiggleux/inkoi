import type { Editor } from '@tiptap/core';
import { useEditorState } from '@tiptap/react';
import { Baseline, ChevronDown } from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import { useEffect, useState } from 'react';
import { ColorPicker } from '@/components/ColorPicker';

/** Teintes lisibles sur fond clair comme sombre ; le surlignage en reprend une version translucide. */
const PALETTE = [
  { name: 'Gris', color: '#8a8f98' },
  { name: 'Brun', color: '#a27b5c' },
  { name: 'Orange', color: '#e8833a' },
  { name: 'Jaune', color: '#d4a72c' },
  { name: 'Vert', color: '#3fa66b' },
  { name: 'Bleu', color: '#3b82f6' },
  { name: 'Violet', color: '#8b5cf6' },
  { name: 'Rose', color: '#db4b9a' },
  { name: 'Rouge', color: '#e5534b' },
];

const translucent = (hex: string) => {
  const n = parseInt(hex.slice(1), 16);
  return `rgba(${n >> 16}, ${(n >> 8) & 255}, ${n & 255}, 0.28)`;
};

type Target = 'text' | 'highlight';

/** Couleur du texte et du surlignage, depuis la barre de mise en forme. */
export function TextColorMenu({ editor }: { editor: Editor }) {
  const [open, setOpen] = useState(false);
  const [custom, setCustom] = useState<Target | null>(null);
  const current = useEditorState({
    editor,
    selector: ({ editor }) => ({
      text: (editor.getAttributes('textStyle').color as string | undefined) ?? null,
      highlight: editor.isActive('highlight')
        ? ((editor.getAttributes('highlight').color as string | undefined) ?? '#fff3a3')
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
        aria-label={`${target === 'text' ? 'Texte' : 'Surlignage'} ${name.toLowerCase()}`}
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
        className="tc-trigger"
        title="Couleur du texte et surlignage"
        aria-expanded={open}
        onClick={() => setOpen((o) => !o)}
      >
        <span className="tc-letter" style={{ background: current.highlight ?? undefined }}>
          <Baseline size={15} style={{ color: current.text ?? undefined }} />
        </span>
        <ChevronDown size={11} />
      </button>
      <AnimatePresence>
        {open && (
          <motion.div
            className="tc-popover"
            initial={{ opacity: 0, y: 6 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: 6 }}
          >
            <p className="tc-label">Couleur du texte</p>
            <div className="tc-grid">
              {swatch('text', 'Par défaut', null)}
              {PALETTE.map((p) => swatch('text', p.name, p.color))}
            </div>
            <p className="tc-label">Surlignage</p>
            <div className="tc-grid">
              {swatch('highlight', 'Aucun', null)}
              {PALETTE.map((p) => swatch('highlight', p.name, p.color))}
            </div>
            <p className="tc-label">Personnalisé</p>
            <div className="tc-custom-tabs">
              {(['text', 'highlight'] as const).map((target) => (
                <button
                  key={target}
                  className={custom === target ? 'active' : ''}
                  onClick={() => setCustom((c) => (c === target ? null : target))}
                >
                  {target === 'text' ? 'Texte…' : 'Surlignage…'}
                </button>
              ))}
            </div>
            {custom && (
              <ColorPicker
                key={custom}
                value={
                  current[custom] ?? (custom === 'text' ? '#7c5cff' : 'rgba(124, 92, 255, 0.28)')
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
