import type { Editor } from '@tiptap/core';
import { useEffect, useState } from 'react';
import { useLocale, useT } from '@/i18n';
import { countWords } from '@/lib/book';
import { readingMinutes } from '@/lib/writing';
import './writing.css';

/** Délai après la dernière frappe avant de recompter (le compte ne ralentit pas la saisie). */
const DELAY = 400;

function measure(editor: Editor) {
  const { doc } = editor.state;
  const text = doc.textBetween(0, doc.content.size, '\n', ' ');
  return { words: countWords(text), signs: text.replace(/\n/g, '').length };
}

/**
 * Compteurs du document (L1.8), dans la barre du document (`editor/DocumentBar.tsx`) : mots, signes (espaces compris) et temps de lecture, recomptés
 * peu après la frappe plutôt qu'à chaque touche : un document de 2 000 blocs reste fluide.
 */
export function DocumentStats({ editor }: { editor: Editor }) {
  const t = useT();
  const locale = useLocale();
  const [counts, setCounts] = useState(() => measure(editor));
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const onUpdate = () => {
      clearTimeout(timer);
      timer = setTimeout(() => setCounts(measure(editor)), DELAY);
    };
    editor.on('update', onUpdate);
    return () => {
      clearTimeout(timer);
      editor.off('update', onUpdate);
    };
  }, [editor]);
  const number = (n: number) => n.toLocaleString(locale);
  return (
    <span className="doc-stats" aria-live="off">
      {t('writing.docStats', {
        words: t('writing.words', { count: counts.words, n: number(counts.words) }),
        signs: number(counts.signs),
        minutes: readingMinutes(counts.words),
      })}
    </span>
  );
}
