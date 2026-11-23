import { Plus, X } from 'lucide-react';
import { memo, useEffect, useMemo, useRef, useState } from 'react';
import { Combobox } from '@/bestiaire/Select';
import { useLocale, useT } from '@/i18n';
import { useLibrary } from '@/store/library';
import { tagColor, tagCounts, tagSuggestions, withoutTag, withTag } from './model';
import { showTag, useTagUi } from './store';
import './tags.css';

const NO_TAGS: string[] = [];

/**
 * Étiquettes d'une page, sous son titre : une pastille par étiquette (clic : ses pages dans le
 * panneau Étiquettes ; croix : la retirer) et un champ pour en ajouter, avec les étiquettes déjà
 * en usage en suggestions. Rangées dans `page_meta.tags` : elles se synchronisent avec la page.
 */
export const PageTags = memo(function PageTags({ pageId }: { pageId: string }) {
  const t = useT();
  // Astuce React : un sélecteur étroit (les étiquettes de cette page) ne redessine pas l'en-tête
  // quand une autre page change ; la constante `NO_TAGS` garde la même référence quand il n'y
  // en a pas, sinon chaque rendu verrait un nouveau tableau.
  const tags = useLibrary((s) => s.metas.get(pageId)?.tags ?? NO_TAGS);
  const editing = useTagUi((s) => s.editing === pageId);
  if (!tags.length && !editing) return null;
  return (
    <div className="page-tags" role="group" aria-label={t('tags.ofPage')}>
      {tags.map((tag) => (
        <span key={tag} className="tag page-tag" data-color={tagColor(tag)}>
          <button
            type="button"
            className="page-tag-name"
            title={t('tags.showPages', { tag })}
            onClick={() => showTag(tag)}
          >
            {tag}
          </button>
          <button
            type="button"
            className="page-tag-remove"
            aria-label={t('tags.remove', { tag })}
            title={t('tags.remove', { tag })}
            onClick={() => void useLibrary.getState().setTags(pageId, withoutTag(tags, tag))}
          >
            <X size={12} aria-hidden />
          </button>
        </span>
      ))}
      {editing ? (
        <TagInput pageId={pageId} tags={tags} />
      ) : (
        <button
          type="button"
          className="page-tag-add"
          aria-label={t('tags.add')}
          title={t('tags.add')}
          onClick={() => useTagUi.getState().edit(pageId)}
        >
          <Plus size={13} aria-hidden />
        </button>
      )}
    </div>
  );
});

/** Champ d'ajout : Entrée ajoute et reste ouvert pour la suivante, Échap ou sortie ferme. */
function TagInput({ pageId, tags }: { pageId: string; tags: string[] }) {
  const t = useT();
  const locale = useLocale();
  const [value, setValue] = useState('');
  const box = useRef<HTMLSpanElement>(null);
  const metas = useLibrary((s) => s.metas);
  const suggestions = useMemo(
    () =>
      tagSuggestions(
        tagCounts(metas, () => true, locale),
        tags,
      ),
    [metas, locale, tags],
  );
  useEffect(() => {
    box.current?.querySelector('input')?.focus();
  }, []);
  const add = (tag: string) => {
    const next = withTag(tags, tag);
    setValue('');
    if (next.length !== tags.length) void useLibrary.getState().setTags(pageId, next);
  };
  const close = () => useTagUi.getState().edit(null);
  return (
    <span
      ref={box}
      className="page-tag-input"
      onBlur={(e) => {
        // La liste des suggestions est dans la boîte : y cliquer ne ferme pas le champ.
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
          if (value.trim()) add(value);
          close();
        }
      }}
    >
      <Combobox
        value={value}
        onChange={setValue}
        onPick={add}
        suggestions={suggestions}
        limit={8}
        maxLength={60}
        placeholder={t('tags.placeholder')}
        aria-label={t('tags.add')}
        onKeyDown={(e) => {
          if (e.key === 'Enter') {
            e.preventDefault();
            if (value.trim()) add(value);
            else close();
          } else if (e.key === 'Escape') {
            e.preventDefault();
            close();
          } else if (e.key === 'Backspace' && !value && tags.length) {
            // Effacer dans un champ vide retire la dernière étiquette, comme une saisie à jetons.
            void useLibrary.getState().setTags(pageId, tags.slice(0, -1));
          }
        }}
      />
    </span>
  );
}
