import { useEditorState, type Editor } from '@tiptap/react';
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useDecor } from '@/store/decor';
import { DecorLayer } from './DecorLayer';
import {
  createDecoration,
  DECOR_WIDTH,
  readDecorations,
  visibleArea,
  type Decoration,
} from './model';

/** Calque des décorations d'un document, à la largeur de son texte. */
export function DocumentDecorations({ editor }: { editor: Editor }) {
  // Mesure son propre élément (posé sur la colonne de texte) : la `ref` d'un parent n'est pas
  // encore attachée quand les effets de ses enfants s'exécutent.
  const shell = useRef<HTMLDivElement>(null);
  const raw = useEditorState({
    editor,
    selector: ({ editor: e }) => e.state.doc.attrs.decorations as unknown,
  });
  const decorations = useMemo(() => readDecorations(raw), [raw]);
  const [width, setWidth] = useState(0);
  useLayoutEffect(() => {
    const el = shell.current;
    if (!el) return;
    const observer = new ResizeObserver(([entry]) => setWidth(entry.contentRect.width));
    observer.observe(el);
    return () => observer.disconnect();
  }, [shell]);
  const scale = width / DECOR_WIDTH;

  const write = (next: Decoration[]) =>
    editor.commands.command(({ tr }) => {
      tr.setDocAttribute('decorations', next.length ? next : null);
      return true;
    });

  // Poser depuis le sélecteur : au milieu de la partie visible du document.
  useEffect(() => {
    return useDecor.getState().register((choice) => {
      const el = shell.current;
      if (!el || !scale) return;
      const box = el.getBoundingClientRect();
      const view = visibleArea();
      const y = Math.max(60, (view.top + view.height / 2 - box.top) / scale);
      const current = readDecorations(editor.state.doc.attrs.decorations);
      // Un peu décalée à chaque fois : deux décorations posées de suite ne se cachent pas.
      const x = DECOR_WIDTH / 2 + ((current.length % 5) - 2) * 40;
      write([...current, createDecoration(choice.type, choice.ref, choice.tone, { x, y })]);
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [editor, scale]);

  return (
    <div ref={shell} className="decor-host">
      {width > 0 && <DecorLayer decorations={decorations} scale={scale} onChange={write} />}
    </div>
  );
}
