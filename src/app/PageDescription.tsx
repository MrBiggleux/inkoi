import { useEffect, useLayoutEffect, useRef } from 'react';
import { MarkdownText } from '@/features/ai/MarkdownText';
import '@/features/ai/chat.css';
import { useT } from '@/i18n';
import { isMac } from '@/lib/platform';
import { useDescriptionEditor } from '@/store/descriptionEditor';
import { useLibrary } from '@/store/library';

/**
 * Description d'une page (#287), entre le titre et le contenu : Markdown léger (gras, italique,
 * code, liens, listes) affiché, et modifiable d'un clic. Masquée par le menu de la page, elle
 * est gardée. Rangée dans les métadonnées (`page_meta`) : elle se synchronise avec la page.
 */
export function PageDescription({
  pageId,
  className = '',
}: {
  pageId: string;
  className?: string;
}) {
  const t = useT();
  // Astuce React : un sélecteur étroit (la description seule) ne redessine pas l'en-tête quand
  // une autre métadonnée de la page change (épingle, étiquettes).
  const description = useLibrary((s) => s.metas.get(pageId)?.description);
  const editing = useDescriptionEditor((s) => s.editing === pageId);
  // Métadonnées lues une fois (elles servent aussi à la bibliothèque et aux menus).
  const loaded = useLibrary((s) => s.loaded);
  useEffect(() => {
    if (!loaded) void useLibrary.getState().load();
  }, [loaded]);

  if (editing)
    return (
      <DescriptionEditor
        pageId={pageId}
        initial={description?.text ?? ''}
        label={t('shell.description.label')}
        placeholder={t('shell.description.placeholder')}
        className={className}
      />
    );
  if (!description || description.hidden) return null;
  return (
    <div
      className={`page-description ${className}`}
      role="button"
      tabIndex={0}
      aria-label={t('shell.description.edit')}
      onClick={(e) => {
        // Un lien de la description s'ouvre ; ailleurs, le clic passe en écriture.
        if ((e.target as HTMLElement).closest('a')) return;
        useDescriptionEditor.getState().edit(pageId);
      }}
      onKeyDown={(e) => {
        if (e.key === 'Enter' && e.target === e.currentTarget) {
          e.preventDefault();
          useDescriptionEditor.getState().edit(pageId);
        }
      }}
    >
      <MarkdownText text={description.text} />
    </div>
  );
}

function DescriptionEditor({
  pageId,
  initial,
  label,
  placeholder,
  className,
}: {
  pageId: string;
  initial: string;
  label: string;
  placeholder: string;
  className: string;
}) {
  const ref = useRef<HTMLTextAreaElement>(null);
  const grow = () => {
    const el = ref.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${el.scrollHeight}px`;
  };
  useLayoutEffect(() => {
    grow();
    const el = ref.current;
    el?.focus({ preventScroll: true });
    el?.setSelectionRange(el.value.length, el.value.length);
  }, []);

  const finish = (save: boolean) => {
    const text = ref.current?.value ?? initial;
    useDescriptionEditor.getState().edit(null);
    if (!save || text === initial) return;
    void useLibrary.getState().setDescription(pageId, text.trim() ? { text, hidden: false } : null);
  };

  return (
    <textarea
      ref={ref}
      className={`page-description-editor ${className}`}
      defaultValue={initial}
      aria-label={label}
      placeholder={placeholder}
      rows={1}
      spellCheck
      onInput={grow}
      onBlur={() => finish(true)}
      onKeyDown={(e) => {
        const mod = isMac ? e.metaKey : e.ctrlKey;
        if (e.key === 'Escape') {
          e.preventDefault();
          finish(false);
        } else if (e.key === 'Enter' && mod) {
          e.preventDefault();
          finish(true);
        }
      }}
    />
  );
}
