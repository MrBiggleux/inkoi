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
 * Compteurs du document (L1.8), en tête de l'onglet Infos (ADR 0019 §2 ; ils étaient dans la barre
 * du document) : mots, signes (espaces compris) et temps de lecture, recomptés peu après la frappe
 * plutôt qu'à chaque touche : un document de 2 000 blocs reste fluide.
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
  const minutes = readingMinutes(counts.words);
  const stats = [
    { id: 'words', value: counts.words, label: t('writing.counts.words', { count: counts.words }) },
    { id: 'signs', value: counts.signs, label: t('writing.counts.signs', { count: counts.signs }) },
    { id: 'reading', value: minutes, label: t('writing.counts.reading', { count: minutes }) },
  ];
  return (
    // `aria-live="off"` : le compte change à chaque pause de frappe, il n'est pas annoncé.
    <dl className="doc-stats" aria-label={t('writing.counts.label')} aria-live="off">
      {stats.map((stat) => (
        <div key={stat.id} className="doc-stat">
          {/* Le nombre d'abord à l'œil, le libellé d'abord dans le balisage (`dt` puis `dd`). */}
          <dt>{stat.label}</dt>
          <dd>{stat.value.toLocaleString(locale)}</dd>
        </div>
      ))}
    </dl>
  );
}
