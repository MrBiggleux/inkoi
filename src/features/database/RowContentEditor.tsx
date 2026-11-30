import type { Editor as TiptapEditor, JSONContent } from '@tiptap/core';
import { Spellcheck } from '@/features/editor/spellcheck';
import { EditorContent, useEditor } from '@tiptap/react';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { activateEditor } from '@/features/editor/activeEditor';
import {
  freezeEnd,
  holdSave,
  isFrozen,
  rewritesOf,
  trackEditor,
} from '@/features/editor/editorFreeze';
import { documentExtensions } from '@/features/editor/extensions';
import { returnPendingImages } from '@/features/editor/imagePending';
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
  /** Fiche en volet, posée par-dessus la page : son éditeur passe devant celui de la page. */
  overlay?: boolean;
}

/**
 * Écritures du contenu en cours, par ligne. Une ligne passe du volet à la pleine page (ADR 0021
 * §4) : le nouvel éditeur lit le contenu pendant que l'ancien finit de l'écrire. Sa lecture attend
 * cette écriture, sinon il partirait d'un texte déjà dépassé et l'enregistrerait par-dessus.
 */
const writing = new Map<string, Promise<unknown>>();
const keyOf = (pageId: string, rowId: string) => `${pageId}/${rowId}`;

/**
 * Contenu riche d'une ligne (#163) : l'éditeur des documents, avec toute la commande « / » (blocs
 * des connecteurs compris). Le contenu est lu à l'ouverture de la fiche, jamais avec la base.
 */
export function RowContentEditor({ pageId, rowId, onPreview, overlay }: Props) {
  const t = useT();
  // `undefined` : en cours de lecture ; `null` : ligne sans contenu.
  const [content, setContent] = useState<JSONContent | null | undefined>(undefined);
  useEffect(() => {
    // Astuce React : la réponse d'une lecture devenue inutile (autre ligne ouverte) est ignorée.
    // Une autre ligne remonte le composant (`key`) : pas d'état à remettre à zéro ici.
    let cancelled = false;
    // « Alléger les pages » (ADR 0020 §4) : une fiche qui s'ouvre pendant que sa base est
    // convertie attend la fin du gel, et relit si la base a été réécrite pendant sa lecture ;
    // elle partirait sinon du contenu d'avant, qu'elle remettrait en base à la première frappe.
    const read = async (): Promise<unknown> => {
      for (;;) {
        await freezeEnd(pageId);
        await (writing.get(keyOf(pageId, rowId)) ?? Promise.resolve());
        const rewrites = rewritesOf(pageId);
        const loaded = await backend.getRowContent(pageId, rowId);
        if (rewrites === rewritesOf(pageId) && !isFrozen(pageId)) return loaded;
      }
    };
    void read().then(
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
  return (
    <Editor
      pageId={pageId}
      rowId={rowId}
      initial={content}
      onPreview={onPreview}
      overlay={overlay}
    />
  );
}

/** Document vide : un seul paragraphe sans texte (la ligne n'a alors pas de contenu). */
function isEmpty(doc: JSONContent): boolean {
  const blocks = doc.content ?? [];
  return (
    blocks.length === 0 ||
    (blocks.length === 1 && blocks[0].type === 'paragraph' && !blocks[0].content?.length)
  );
}

function Editor({
  pageId,
  rowId,
  initial,
  onPreview,
  overlay,
}: Props & { initial: JSONContent | null }) {
  const t = useT();
  // Fiche qui se ferme : les blocs image encore en attente reprennent leur image avant la
  // dernière écriture. Nettoyage d'un effet de mise en page : il passe avant le démontage de
  // l'éditeur et avant celui de l'enregistrement différé (voir `DocumentEditor`).
  const editorRef = useRef<TiptapEditor | null>(null);
  useLayoutEffect(() => {
    return () => {
      const live = editorRef.current;
      if (live && !live.isDestroyed) returnPendingImages(live.view);
    };
  }, []);
  const save = useDebouncedCallback((doc: JSONContent) => {
    const send = () => {
      const key = keyOf(pageId, rowId);
      const write = backend.setRowContent(pageId, rowId, isEmpty(doc) ? null : doc).then(
        (preview) => onPreview(preview),
        (error: unknown) => toast(describeError(error), 'error'),
      );
      writing.set(key, write);
      void write.finally(() => {
        if (writing.get(key) === write) writing.delete(key);
      });
      return write;
    };
    // Garde à l'enregistrement (« Alléger les pages », ADR 0020 §4) : pendant que la base est
    // convertie, rien ne part de cette fiche. Ce contenu n'a pas de fusion : s'il repart après la
    // conversion, il remet l'ancien avec ce qui a été saisi entre-temps (rien n'est perdu), et
    // l'action reconvertit la base (`redo`).
    if (!holdSave(pageId, send, { redo: true })) void send();
  }, 600);
  // Modifications de cet éditeur, comptées : une relecture ne remplace pas ce qui vient de changer.
  const changes = useRef(0);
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
    onUpdate: ({ editor }) => {
      changes.current += 1;
      save(editor.getJSON());
    },
  });
  // Panneau de droite (ADR 0021 §4) : Insérer et Format agissent sur ce contenu, Infos en montre
  // le sommaire, tant que la ligne est ouverte, en volet comme en pleine page. À la fermeture,
  // l'éditeur du document resté dessous (vue d'une base dans une page) reprend la main.
  useLayoutEffect(() => {
    editorRef.current = editor;
  });
  useEffect(() => {
    if (!editor) return;
    return activateEditor(editor, { overlay });
  }, [editor, overlay]);
  // « Alléger les pages » (ADR 0020 §4) réécrit cette fiche hors de l'éditeur : il est gelé le
  // temps de la conversion, son écriture en cours est attendue, puis il relit son contenu sans
  // rien enregistrer (sauf s'il a été modifié entre-temps : il garde alors le sien, voir `save`).
  useEffect(() => {
    if (!editor) return;
    return trackEditor(pageId, editor, {
      settle: () =>
        (writing.get(keyOf(pageId, rowId)) ?? Promise.resolve()).then(
          () => undefined,
          () => undefined,
        ),
      reload: async () => {
        const seen = changes.current;
        const content = (await backend.getRowContent(pageId, rowId)) as JSONContent | null;
        if (editor.isDestroyed) return false;
        // Modifiée pendant la relecture : elle garde son contenu, qui repartira avec ce qui
        // vient d'y être saisi, et la base sera reconvertie.
        if (changes.current !== seen) return true;
        editor.commands.setContent(content ?? '', { emitUpdate: false });
        return false;
      },
    });
  }, [editor, pageId, rowId]);
  return <EditorContent editor={editor} />;
}
