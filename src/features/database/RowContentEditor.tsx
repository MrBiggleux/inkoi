import type { JSONContent } from '@tiptap/core';
import { Spellcheck } from '@/features/editor/spellcheck';
import { EditorContent, useEditor } from '@tiptap/react';
import { useEffect, useState } from 'react';
import { documentExtensions } from '@/features/editor/extensions';
import { useT } from '@/i18n';
import { describeError } from '@/i18n/errors';
import { backend } from '@/lib/backend';
import { useDebouncedCallback } from '@/lib/hooks';
import type { RowPreview } from '@/lib/rowContent';
import { toast } from '@/store/toasts';
import '@/features/editor/editor.css';
import '@/features/editor/rich.css';

interface Props {
  pageId: string;
  rowId: string;
  /** Aperçu de la carte après chaque enregistrement. */
  onPreview: (preview: RowPreview | null) => void;
}

/**
 * Contenu riche d'une ligne (#163) : l'éditeur des documents, avec toute la commande « / » (blocs
 * des connecteurs compris). Le contenu est lu à l'ouverture de la fiche, jamais avec la base.
 */
export function RowContentEditor({ pageId, rowId, onPreview }: Props) {
  const t = useT();
  // `undefined` : en cours de lecture ; `null` : ligne sans contenu.
  const [content, setContent] = useState<JSONContent | null | undefined>(undefined);
  useEffect(() => {
    // Astuce React : la réponse d'une lecture devenue inutile (autre ligne ouverte) est ignorée.
    // Une autre ligne remonte le composant (`key`) : pas d'état à remettre à zéro ici.
    let cancelled = false;
    backend.getRowContent(pageId, rowId).then(
      (loaded) => {
        if (!cancelled) setContent((loaded as JSONContent | null) ?? null);
      },
      (error: unknown) => {
        if (!cancelled) {
          toast(describeError(error), 'error');
          setContent(null);
        }
      },
    );
    return () => {
      cancelled = true;
    };
  }, [pageId, rowId]);

  if (content === undefined) {
    return (
      <div
        className="row-content loading"
        aria-busy="true"
        aria-label={t('database.row.loading')}
      />
    );
  }
  return <Editor pageId={pageId} rowId={rowId} initial={content} onPreview={onPreview} />;
}

/** Document vide : un seul paragraphe sans texte (la ligne n'a alors pas de contenu). */
function isEmpty(doc: JSONContent): boolean {
  const blocks = doc.content ?? [];
  return (
    blocks.length === 0 ||
    (blocks.length === 1 && blocks[0].type === 'paragraph' && !blocks[0].content?.length)
  );
}

function Editor({ pageId, rowId, initial, onPreview }: Props & { initial: JSONContent | null }) {
  const t = useT();
  const save = useDebouncedCallback((doc: JSONContent) => {
    backend.setRowContent(pageId, rowId, isEmpty(doc) ? null : doc).then(
      (preview) => onPreview(preview),
      (error: unknown) => toast(describeError(error), 'error'),
    );
  }, 600);
  const editor = useEditor({
    extensions: [...documentExtensions(pageId), Spellcheck],
    content: initial ?? '',
    editorProps: {
      attributes: {
        class: 'prose row-content',
        'aria-label': t('database.row.content'),
        spellcheck: 'false',
      },
    },
    onUpdate: ({ editor }) => save(editor.getJSON()),
  });
  return <EditorContent editor={editor} />;
}
