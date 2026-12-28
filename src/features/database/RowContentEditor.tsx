import type { Editor as TiptapEditor, JSONContent } from '@tiptap/core';
import type { Node as PMNode } from '@tiptap/pm/model';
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
import { flashBlock } from '@/features/editor/searchFlash';
import { SpecialCharsDialog } from '@/features/editor/SpecialCharsDialog';
import { TableGridHost } from '@/features/editor/tableGrid';
import { AiSlashPrompt } from '@/features/ai/AiSlashPrompt';
import { useT } from '@/i18n';
import { describeError } from '@/i18n/errors';
import { backend } from '@/lib/backend';
import { useDebouncedCallback } from '@/lib/hooks';
import { scrollBehavior } from '@/lib/motion';
import type { RowPreview } from '@/lib/rowContent';
import { useAgenda } from '@/store/agenda';
import { linksMayHaveChanged } from '@/store/linkIndex';
import { useSearchTarget } from '@/store/searchTarget';
import { toast } from '@/store/toasts';
import { useWorkspace } from '@/store/workspace';
import '@/features/editor/editor.css';
import '@/features/editor/rich.css';
import { ImageCover, type ImageCoverOptions } from '@/features/editor/imageCover';

interface Props {
  pageId: string;
  rowId: string;
  /** Aperçu de la carte après chaque enregistrement. */
  onPreview: (preview: RowPreview | null) => void;
  /** Fiche en volet, posée par-dessus la page : son éditeur passe devant celui de la page. */
  overlay?: boolean;
  /** « Mettre en couverture » sur ses images (`useRowImageMove`) ; lu à la création de l'éditeur. */
  imageCover?: ImageCoverOptions;
}

/**
 * Contenu riche d'une ligne (#163) : l'éditeur des documents, avec toute la commande « / » (blocs
 * des connecteurs compris). Le contenu est lu à l'ouverture de la fiche, jamais avec la base.
 */
export function RowContentEditor({ pageId, rowId, onPreview, overlay, imageCover }: Props) {
  const t = useT();
  // `undefined` : en cours de lecture ; `null` : ligne sans contenu.
  const [content, setContent] = useState<JSONContent | null | undefined>(undefined);
  useEffect(() => {
    // Astuce React : la réponse d'une lecture devenue inutile (autre ligne ouverte) est ignorée.
    // Une autre ligne remonte le composant (`key`) : pas d'état à remettre à zéro ici.
    let cancelled = false;
    /*
     * Deux attentes avant de lire, chacune à sa place :
     * - une écriture en cours de la même base (du volet à la pleine page, ADR 0021 §4, l'ancien
     *   éditeur finit d'écrire pendant que le nouveau lit) : le moteur fait attendre la lecture
     *   (`backend/readAfterWrite.ts`), rien à faire ici ;
     * - « Alléger les pages » (ADR 0020 §4) : une fiche qui s'ouvre pendant que sa base est
     *   convertie attend la fin du gel, et relit si la base a été réécrite pendant sa lecture ;
     *   elle partirait sinon du contenu d'avant, qu'elle remettrait en base à la première frappe.
     *   Le gel retient des enregistrements qui ne sont pas encore partis : le moteur ne les
     *   connaît pas, c'est donc bien ici qu'on l'attend.
     */
    const read = async (): Promise<unknown> => {
      for (;;) {
        await freezeEnd(pageId);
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
      imageCover={imageCover}
    />
  );
}

/**
 * Étendue du bloc qui porte le nœud d'identifiant `nodeId` : la case à cocher elle-même, ou le
 * bloc où est écrite une date. `null` s'il n'est plus là.
 */
function nodeRange(doc: PMNode, nodeId: string): { from: number; to: number } | null {
  let range: { from: number; to: number } | null = null;
  doc.descendants((node, pos) => {
    if (range) return false;
    if (node.attrs.id !== nodeId) return true;
    if (node.isBlock) range = { from: pos, to: pos + node.nodeSize };
    else {
      const $pos = doc.resolve(pos);
      range = { from: $pos.before(), to: $pos.after() };
    }
    return false;
  });
  return range;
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
  imageCover,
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
  // Dernière écriture émise par cette fiche ; elle ne rejette jamais (l'échec est dit par un
  // message). Le gel l'attend avant de convertir la base (`settle`, plus bas).
  const lastWrite = useRef<Promise<void>>(Promise.resolve());
  const save = useDebouncedCallback((doc: JSONContent) => {
    const send = () => {
      const write = backend.setRowContent(pageId, rowId, isEmpty(doc) ? null : doc).then(
        (preview) => {
          onPreview(preview);
          // Ce qui cite quoi a pu changer (ADR 0021 §5) : les rétroliens affichés se relisent,
          // sans toucher à la date de la base (`store/linkIndex.ts`). Les tâches de ce contenu
          // rejoignent la vue Tâches.
          linksMayHaveChanged();
          useAgenda.getState().updateRow(pageId, rowId, isEmpty(doc) ? null : doc);
          // La base a changé (récents, « modifié il y a »), sans que ses lignes changent.
          useWorkspace.getState().rowContentSaved(pageId);
        },
        (error: unknown) => toast(describeError(error), 'error'),
      );
      lastWrite.current = write;
      return write;
    };
    // Garde à l'enregistrement (« Alléger les pages », ADR 0020 §4) : pendant que la base est
    // convertie, rien ne part de cette fiche. Ce contenu n'a pas de fusion : s'il repart après la
    // conversion, il remet l'ancien avec ce qui a été saisi entre-temps (rien n'est perdu), et
    // l'action reconvertit la base (`redo`).
    if (!holdSave(pageId, send, { redo: true, row: rowId, content: isEmpty(doc) ? null : doc }))
      return send();
  }, 600);
  // Modifications de cet éditeur, comptées : une relecture ne remplace pas ce qui vient de changer.
  const changes = useRef(0);
  const editor = useEditor({
    extensions: [
      ...documentExtensions(pageId),
      Spellcheck,
      ...(imageCover ? [ImageCover.configure(imageCover)] : []),
    ],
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
  // Tâche ouverte depuis la vue Tâches (ADR 0021 §5) : la case est sélectionnée, montrée et mise
  // en valeur, une fois la vue de l'éditeur montée. Suivie, et non lue une fois : la fiche déjà
  // ouverte sur cette ligne va aussi à la tâche (la rouvrir ne la remonte pas).
  // Astuce React : un sélecteur qui rend une chaîne ou `null` ne fait rendre la fiche que si la
  // cible de cette ligne change, pas à chaque recherche ailleurs.
  const target = useSearchTarget((s) =>
    s.rowTarget?.pageId === pageId && s.rowTarget.rowId === rowId ? s.rowTarget.nodeId : null,
  );
  // Fin de la mise en valeur : gardée hors de l'effet, que la cible consommée relance.
  const flashTimer = useRef(0);
  useEffect(() => {
    const flash = flashTimer;
    return () => window.clearTimeout(flash.current);
  }, []);
  useEffect(() => {
    if (!editor || target === null) return;
    const nodeId = target;
    const show = () => {
      if (editor.isDestroyed) return;
      useSearchTarget.getState().doneRow();
      const range = nodeRange(editor.state.doc, nodeId);
      if (!range) return;
      editor
        .chain()
        .focus(range.from + 1)
        .run();
      // Au milieu de la fiche, comme une note de bas de page : au bord, la case passerait sous le
      // pied de la fiche (« Nouvelle ligne »).
      const dom = editor.view.nodeDOM(range.from);
      if (dom instanceof HTMLElement)
        dom.scrollIntoView?.({ behavior: scrollBehavior(), block: 'center' });
      window.clearTimeout(flashTimer.current);
      flashTimer.current = flashBlock(editor.view, range.from, range.to);
    };
    if (editor.isInitialized) show();
    else editor.on('create', show);
    return () => {
      editor.off('create', show);
    };
  }, [editor, target]);
  // « Alléger les pages » (ADR 0020 §4) réécrit cette fiche hors de l'éditeur : il est gelé le
  // temps de la conversion, son écriture en cours est attendue, puis il relit son contenu sans
  // rien enregistrer (sauf s'il a été modifié entre-temps : il garde alors le sien, voir `save`).
  useEffect(() => {
    if (!editor) return;
    return trackEditor(pageId, editor, {
      // Une tâche cochée depuis la vue Tâches ne réécrit que sa ligne : seules ses fiches relisent.
      row: rowId,
      // Sa propre écriture, pas la table des écritures du moteur : le gel attend ce que cet
      // éditeur a émis, et `backend.lightenPage` attend de son côté toute écriture en cours de la
      // base (`readAfterWrite`), y compris celle d'une fiche déjà refermée.
      settle: () => lastWrite.current,
      reload: async () => {
        const seen = changes.current;
        const content = (await backend.getRowContent(pageId, rowId)) as JSONContent | null;
        if (editor.isDestroyed) return false;
        // Modifiée pendant la relecture : elle garde son contenu, qui repartira avec ce qui
        // vient d'y être saisi, et la base sera reconvertie.
        if (changes.current !== seen) return true;
        // Hors de l'historique : ⌘/Ctrl + Z ne remet pas le contenu d'avant la réécriture (une
        // image déplacée vers la couverture reviendrait sinon aux deux endroits).
        editor
          .chain()
          .setMeta('addToHistory', false)
          .setContent(content ?? '', { emitUpdate: false })
          .run();
        return false;
      },
    });
  }, [editor, pageId, rowId]);
  return (
    <>
      <EditorContent editor={editor} />
      {/* Caractères spéciaux, depuis le menu « / » de ce contenu. */}
      <SpecialCharsDialog editor={editor} />
      {/* « / Tableau » et « / IA », comme dans un document. */}
      {editor && <TableGridHost editor={editor} />}
      {editor && <AiSlashPrompt editor={editor} />}
    </>
  );
}
