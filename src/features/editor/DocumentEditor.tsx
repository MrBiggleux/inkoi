import type { JSONContent } from '@tiptap/core';
import { FootnoteEditorHost, FootnoteList } from './FootnoteViews';
import { SelectionMenu } from './moveText';
import { Spellcheck } from './spellcheck';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { EditorContent, useEditor, useEditorState, type Editor } from '@tiptap/react';
import { BubbleMenu } from '@tiptap/react/menus';
import { Tags } from 'lucide-react';
import type { Node as PMNode } from '@tiptap/pm/model';
import * as Y from 'yjs';
import { AiSelectionMenu } from '@/features/ai/AiSelectionMenu';
import { PageAiPanel } from '@/features/ai/PageAiPanel';
import { ReviewPanel } from '@/features/ai/ReviewPanel';
import { AiReview } from '@/features/ai/reviewPlugin';
import { useT } from '@/i18n';
import { describeError } from '@/i18n/errors';
import { backend } from '@/lib/backend';
import { useDebouncedCallback } from '@/lib/hooks';
import { openExternal } from '@/lib/links';
import type { Page } from '@/lib/types';
import { useAgenda } from '@/store/agenda';
import { toast } from '@/store/toasts';
import { useWorkspace } from '@/store/workspace';
import { bookOf } from '@/lib/book';
import { shortcutText } from '@/lib/shortcuts';
import { CLEAR_TOOL, MARK_TOOLS, readMarks, type MarkState } from './markTools';
import {
  keepEditorFocus,
  leaveBar,
  moveInToolbar,
  nativeOf,
  pasteIntoEditor,
  SELECTION_BAR,
  shouldShowBar,
} from './selectionBar';
import { SpecialCharsDialog } from './SpecialCharsDialog';
import { hasCharacterFormat } from './textMarks';
import { IndexTermDialog } from './IndexTermDialog';
import { DocumentToolbar } from './DocumentToolbar';
import { openIndexTerm } from './indexTerms';
import { BlockHandle } from './BlockHandle';
import { TableMenu } from './blocks';
import { FRAGMENT, fromBase64, toBase64 } from './collab';
import { collaborationExtensions, type ContentProblem } from './sharedContent';
import { documentExtensions } from './extensions';
import { ImageCover } from './imageCover';
import { returnPendingImages } from './imagePending';
import { activateEditor } from './activeEditor';
import { freezeEnd, holdSave, rewritesOf, trackEditor } from './editorFreeze';
import { TableGridHost } from './tableGrid';
import { AiSlashPrompt } from '@/features/ai/AiSlashPrompt';
import { DocumentDecorations } from '@/features/decor/DocumentDecorations';
import { usePageImageMove } from '@/features/cover/usePageImageMove';
import { HeavyPageNotice } from '@/features/lighten/HeavyPageNotice';
import { Backlinks } from './pageLinks';
import { EditorLinkHover, LinkButton } from './LinkTools';
import { TextCaseMenu } from './TextCaseMenu';
import { TextColorMenu } from './TextColorMenu';
import { TaskDetailsHost } from './richTask';
import { TaskProgressFeed } from './taskProgress';
import { useSearchTarget, type BlockTarget } from '@/store/searchTarget';
import { flashBlock } from './searchFlash';
import './editor.css';
import './rich.css';

/** Origine des mises à jour lues au chargement : elles sont déjà enregistrées. */
const LOADED = Symbol('loaded');

interface LoadedDoc {
  ydoc: Y.Doc;
  /** Page reçue avant son journal (#101) : lecture seule jusqu'à son arrivée. */
  awaiting: boolean;
  /** Aucun état Yjs (moteur de démo) : l'éditeur l'amorce depuis le contenu de la page. */
  seed: boolean;
  /** Réécritures de la page hors de ses éditeurs, comptées avant de lire cet état (`rewritesOf`). */
  rewrites: number;
}

/**
 * Document à blocs, tenu en Yjs (#101, ADR 0005) : l'état est un `Y.Doc` chargé depuis le moteur,
 * chaque modification part en mise à jour Yjs (fusionnable avec celles des autres appareils) avec
 * le JSON du document, qui reste le contenu de la page (index, exports).
 */
export function DocumentEditor({ page }: { page: Page }) {
  const [loaded, setLoaded] = useState<LoadedDoc | null>(null);
  const [error, setError] = useState<unknown>(null);

  useEffect(() => {
    // Astuce React : l'effet crée sa ressource et la détruit au nettoyage ; en mode strict il
    // s'exécute deux fois, la première réponse est alors ignorée (`cancelled`).
    const ydoc = new Y.Doc();
    let cancelled = false;
    // Page en cours de conversion (« Alléger les pages », ADR 0020 §4) : l'éditeur attend la fin
    // du gel pour lire son état, il lirait sinon celui d'avant. Le nombre de réécritures est noté
    // juste avant la lecture : un état lu avant une réécriture se reconnaît ensuite.
    let rewrites = 0;
    void freezeEnd(page.id)
      .then(() => {
        rewrites = rewritesOf(page.id);
        return backend.getDocState(page.id);
      })
      .then(
        ({ updates, awaiting }) => {
          if (cancelled) return;
          Y.transact(
            ydoc,
            () => updates.forEach((u) => Y.applyUpdate(ydoc, fromBase64(u))),
            LOADED,
          );
          setLoaded({ ydoc, awaiting, seed: updates.length === 0, rewrites });
        },
        (e: unknown) => {
          if (!cancelled) setError(e);
        },
      );
    return () => {
      cancelled = true;
      ydoc.destroy();
    };
  }, [page.id]);

  if (error) {
    return (
      <p className="editor-notice" role="alert">
        {describeError(error)}
      </p>
    );
  }
  if (!loaded) return <div className="editor-loading" aria-busy="true" />;
  return <CollaborativeEditor page={page} doc={loaded} />;
}

function CollaborativeEditor({ page, doc }: { page: Page; doc: LoadedDoc }) {
  const t = useT();
  // Partie d'un livre (L1.7) : la barre de mise en forme propose « Ajouter à l'index ».
  const inBook = useWorkspace((s) => bookOf(s.pages, page.id) !== null);
  const { ydoc } = doc;
  // Détail de l'erreur du schéma (nœud refusé) : montré sous l'avertissement, pour le signaler.
  const [invalid, setInvalid] = useState<string | null>(null);
  // Problème nommé (marque ou élément inconnu), sinon le message d'erreur tel quel.
  const describeProblem = (problem: ContentProblem) =>
    problem.kind === 'other'
      ? problem.message || '?'
      : t(problem.kind === 'mark' ? 'editor.collab.unknownMark' : 'editor.collab.unknownNode', {
          name: problem.name,
        });
  // Mises à jour pas encore enregistrées ; le JSON du document est lu à l'enregistrement (au plus
  // toutes les 600 ms), plus à chaque frappe : sur 2 000 blocs, `getJSON` coûte plusieurs ms.
  const pending = useRef<Uint8Array[]>([]);
  // Fusions en échec de cet éditeur, et de quoi relancer son enregistrement (posé après lui).
  const mergeFailures = useRef(0);
  const retry = useRef(() => {});
  const editorRef = useRef<Editor | null>(null);
  // Dernier JSON connu, pris à la destruction de l'éditeur : un enregistrement fait ensuite
  // (fermeture de la page) ne perd rien.
  const latest = useRef<JSONContent | null>(null);
  // Page qui se ferme : les blocs image encore en attente de leur pièce jointe reprennent leur
  // image, tant que l'éditeur vit. Astuce React : au démontage, le nettoyage d'un effet de mise en
  // page (`useLayoutEffect`) d'un parent s'exécute avant le démontage de ses enfants ; celui d'un
  // effet ordinaire, après. Or `EditorContent`, une fois démonté, ne répercute plus un changement
  // dans le document Yjs : la restitution n'entrait que dans le JSON, et la page rouverte (lue de
  // Yjs) montrait un bloc vide. Ici la mise à jour Yjs part encore, et l'enregistrement différé,
  // dont le nettoyage vient ensuite, écrit la page une dernière fois, image comprise.
  useLayoutEffect(() => {
    return () => {
      const live = editorRef.current;
      if (live && !live.isDestroyed) returnPendingImages(live.view);
    };
  }, []);
  const save = useDebouncedCallback(() => {
    const updates = pending.current.splice(0);
    const live = editorRef.current;
    const content = live && !live.isDestroyed ? live.getJSON() : latest.current;
    if (!updates.length || !content) return;
    const merged = Y.mergeUpdates(updates);
    const update = toBase64(merged);
    const write = () => {
      // Page réécrite hors de cet éditeur depuis qu'il a lu son état (« Alléger les pages »,
      // ADR 0020 §4) : son JSON est resté à l'état d'avant et ne doit plus jamais s'écrire. Sa
      // mise à jour Yjs, elle, reste juste : le moteur la fusionne et relit le contenu de l'état.
      if (rewritesOf(page.id) !== doc.rewrites)
        return useWorkspace
          .getState()
          .mergeDoc(page.id, update)
          .catch((error: unknown) => {
            // Fusion en échec : la saisie n'est pas perdue en silence. Elle reprend sa place en
            // tête de ce qui reste à enregistrer, l'échec est dit, et l'enregistrement est
            // retenté une fois (à la fermeture de cet éditeur au plus tard).
            pending.current.unshift(merged);
            toast(describeError(error), 'error');
            if (mergeFailures.current++ === 0) retry.current();
          });
      useAgenda.getState().updateDocument(page.id, content);
      return useWorkspace.getState().saveDoc(page.id, update, content);
    };
    // Garde à l'enregistrement : pendant que la page est convertie, rien ne part. Ce qui a été
    // saisi entre-temps (légende d'une image, bloc qui se rafraîchit, image en cours
    // d'enregistrement) est retenu, puis fusionné ou enregistré selon que la page a été réécrite.
    // Retenu par un gel : il repart à sa fin, que la sortie attend aussi (`freezesOver`).
    if (!holdSave(page.id, write)) return write();
  }, 600);
  // Astuce React : une ref ne s'écrit pas pendant le rendu ; elle reçoit `save` juste après.
  useLayoutEffect(() => {
    retry.current = save;
  });

  useEffect(() => {
    const onUpdate = (update: Uint8Array, origin: unknown) => {
      if (origin === LOADED) return;
      pending.current.push(update);
      save();
    };
    ydoc.on('update', onUpdate);
    return () => ydoc.off('update', onUpdate);
  }, [ydoc, save]);

  // « Mettre en couverture », dans le menu d'une image : le geste de la page (`usePageImageMove`).
  const imageMove = usePageImageMove(page.id, page.cover ?? null);

  const editor = useEditor({
    extensions: [
      ...documentExtensions(page.id, true),
      // Avancement des cases de la page, pour son en-tête.
      TaskProgressFeed.configure({ pageId: page.id }),
      ImageCover.configure(imageMove.options),
      // Orthographe sur l'appareil (#103) ; remplace celle de la WebView, qui soulignerait en double.
      Spellcheck,
      // Menu de la sélection (après le correcteur : un mot souligné garde ses suggestions).
      SelectionMenu.configure({ pageId: page.id }),
      // Propositions de « Relire et corriger » (#103), en décorations.
      AiReview,
      // Contenu fusionné de deux appareils réparé à la lecture ; un contenu que ce schéma ne sait
      // pas afficher (version plus récente…) n'est ni supprimé ni réécrit : l'éditeur passe en
      // lecture seule (`sharedContent.ts`).
      // Le premier problème signalé est gardé pour le détail de l'avertissement. Une insertion
      // refusée (collage, modèle, IA) n'a rien écrit : elle est seulement dite.
      ...collaborationExtensions(ydoc, {
        onProblem: (problem) => setInvalid((shown) => shown ?? describeProblem(problem)),
        onRefused: () => toast(t('editor.collab.refused'), 'error'),
      }),
    ],
    // Contrôle de TipTap : un document reçu que ProseMirror refuse encore (`check()`) cesse d'être
    // reçu, et la garde de `sharedContent.ts` cesse d'écrire et le signale ; une insertion refusée
    // échoue. Sans gestionnaire, TipTap lèverait l'erreur.
    enableContentCheck: true,
    onContentError: () => {},
    editable: !doc.awaiting,
    editorProps: {
      attributes: { class: 'prose', spellcheck: 'false' },
      handleClick: (_view, _pos, event) => {
        const anchor = (event.target as HTMLElement).closest<HTMLAnchorElement>('a[href]');
        if (!anchor || !(event.ctrlKey || event.metaKey)) return false;
        void openExternal(anchor.href);
        return true;
      },
    },
    onCreate: ({ editor }) => {
      latest.current = editor.getJSON();
      // Moteur sans état Yjs (démo) : le document est amorcé depuis son contenu, hors historique.
      const content = page.content as JSONContent | null;
      if (!doc.seed || !content?.content?.length || ydoc.getXmlFragment(FRAGMENT).length) return;
      editor
        .chain()
        .command(({ tr }) => {
          tr.setMeta('addToHistory', false);
          return true;
        })
        .setContent(content)
        .command(({ tr }) => {
          for (const [key, value] of Object.entries(content.attrs ?? {}))
            tr.setDocAttribute(key, value ?? null);
          return true;
        })
        .run();
    },
    onDestroy: () => {
      const live = editorRef.current;
      if (live) latest.current = live.getJSON();
    },
  });
  // L'instance courante (TipTap peut en recréer une au montage) : lue par l'enregistrement.
  useLayoutEffect(() => {
    editorRef.current = editor;
  });
  useEffect(() => {
    if (invalid !== null) editor.setEditable(false);
  }, [editor, invalid]);
  // Éditeur ouvert, pour le panneau Sommaire (#82).
  useEffect(() => {
    if (!editor) return;
    return activateEditor(editor);
  }, [editor]);
  // « Alléger les pages » (ADR 0020 §4) gèle cet éditeur le temps de réécrire la page ; la
  // page réécrite, la révision le remplace par un neuf (`replaced`).
  useEffect(() => {
    if (!editor) return;
    return trackEditor(page.id, editor, { replaced: true });
  }, [editor, page.id]);

  // Résultat de recherche (#5) ou bloc cité (#21) : le bloc est sélectionné, montré et mis en
  // valeur, une fois la vue de l'éditeur montée (évènement `create` de Tiptap).
  useEffect(() => {
    if (!editor) return;
    const target = useSearchTarget.getState().peek(page.id);
    if (target === null) return;
    let timer = 0;
    const show = () => {
      if (editor.isDestroyed) return;
      useSearchTarget.getState().done();
      const range = blockRange(editor.state.doc, target);
      if (!range) return;
      editor
        .chain()
        .focus(range.from + 1)
        .scrollIntoView()
        .run();
      timer = flashBlock(editor.view, range.from, range.to);
    };
    if (editor.isInitialized) show();
    else editor.on('create', show);
    return () => {
      editor.off('create', show);
      window.clearTimeout(timer);
    };
  }, [editor, page.id]);

  // Ne re-rend la barre que lorsque l'état des marques change.
  const active = useEditorState({
    editor,
    selector: ({ editor }) => ({ ...readMarks(editor), formatted: hasCharacterFormat(editor) }),
    equalityFn: sameMarks,
  });

  return (
    <>
      <BubbleMenu
        editor={editor}
        className="bubble-menu selection-bar"
        role="toolbar"
        aria-label={t('editor.format.selection')}
        // Près d'un bord, la barre reste dans la fenêtre (8 px de marge, comme les popovers).
        options={{ shift: { padding: 8 }, flip: { padding: 8 } }}
        onKeyDown={(event) => moveInToolbar(editor, event)}
        // Tab depuis le texte arrive sur la barre (TipTap lui donne `tabindex="0"`) : le focus
        // passe à son premier bouton. Pas en revenant d'un bouton (Maj + Tab), qui en sortirait.
        onFocus={(event) => {
          const native = nativeOf<FocusEvent>(event);
          const bar = event.currentTarget;
          if (native.target !== bar || bar.contains(native.relatedTarget as Node | null)) return;
          bar.querySelector<HTMLButtonElement>('.bubble-group > button:not(:disabled)')?.focus();
        }}
        pluginKey={SELECTION_BAR}
        // Sortie de la barre par Tab ou par un clic ailleurs : elle se cache (Tiptap ne le fait
        // qu'à la sortie de l'éditeur, et le focus était déjà dans la barre).
        onBlur={(event) => leaveBar(editor, event)}
        onMouseDown={keepEditorFocus}
        onPaste={(event) => pasteIntoEditor(editor, event)}
        shouldShow={shouldShowBar}
      >
        <div className="bubble-group" role="group" aria-label={t('editor.format.characters')}>
          {MARK_TOOLS.filter((tool) => tool.mark !== 'highlight').map((tool) => (
            <MarkButton key={tool.mark} editor={editor} tool={tool} on={active[tool.mark]} />
          ))}
        </div>
        <div className="bubble-group" role="group" aria-label={t('editor.format.tools')}>
          <MarkButton editor={editor} tool={HIGHLIGHT_TOOL} on={active.highlight} />
          <TextColorMenu editor={editor} />
          <TextCaseMenu editor={editor} className="icon-btn" />
          <LinkButton editor={editor} className="icon-btn" />
          <button
            type="button"
            className="icon-btn"
            title={t('common.withShortcut', {
              label: t(CLEAR_TOOL.label),
              keys: shortcutText(CLEAR_TOOL.shortcut, t),
            })}
            aria-label={t(CLEAR_TOOL.label)}
            disabled={!active.formatted}
            onClick={() => editor.chain().focus().clearFormatting().run()}
          >
            <CLEAR_TOOL.icon size={15} aria-hidden />
          </button>
          {inBook && (
            <button
              type="button"
              className="icon-btn"
              title={t('editor.indexTerm.addTitle', { keys: shortcutText('indexTerm', t) })}
              aria-label={t('editor.indexTerm.addTitle', { keys: shortcutText('indexTerm', t) })}
              onClick={() => openIndexTerm(editor)}
            >
              <Tags size={15} aria-hidden />
            </button>
          )}
          <AiSelectionMenu editor={editor} pageId={page.id} />
        </div>
      </BubbleMenu>
      <TableMenu editor={editor} />
      <TableGridHost editor={editor} />
      <AiSlashPrompt editor={editor} />
      {(doc.awaiting || invalid !== null) && (
        <div className="editor-notice" role="status">
          <p>{t(invalid !== null ? 'editor.collab.invalid' : 'editor.collab.awaiting')}</p>
          {invalid !== null && (
            <details className="editor-notice-detail">
              <summary>{t('editor.collab.detail')}</summary>
              <code>{invalid}</code>
            </details>
          )}
        </div>
      )}
      <HeavyPageNotice pageId={page.id} />
      {/* La marge gauche fait partie de la zone : la poignée de bloc y reste visible au survol. */}
      <div className="editor-shell">
        <BlockHandle editor={editor} />
        <EditorContent editor={editor} />
        <DocumentDecorations editor={editor} />
      </div>
      <FootnoteList editor={editor} />
      {/* Barre d'outils du document, rendue en haut de la zone de contenu (portail). */}
      <DocumentToolbar editor={editor} />
      <FootnoteEditorHost editor={editor} />
      <IndexTermDialog />
      <SpecialCharsDialog editor={editor} />
      <TaskDetailsHost editor={editor} />
      <ReviewPanel editor={editor} pageId={page.id} />
      <PageAiPanel editor={editor} pageId={page.id} />
      <button
        className="editor-tail"
        tabIndex={-1}
        aria-label={t('editor.format.addLineAtEnd')}
        onClick={() => {
          // Comme Notion : un clic sous le texte reprend la dernière ligne vide ou en crée une.
          const last = editor.state.doc.lastChild;
          const chain = editor.chain();
          if (!(last?.type.name === 'paragraph' && last.content.size === 0))
            chain.insertContentAt(editor.state.doc.content.size, { type: 'paragraph' });
          chain.focus('end').run();
          // `focus()` de TipTap attend l'image suivante : on donne le focus tout de suite pour ne perdre aucune frappe.
          editor.view.focus();
        }}
      />
      <EditorLinkHover editor={editor} />
      <Backlinks pageId={page.id} />
    </>
  );
}

const HIGHLIGHT_TOOL = MARK_TOOLS.find((tool) => tool.mark === 'highlight')!;

type BarState = MarkState & { formatted: boolean };
const sameMarks = (a: BarState | null, b: BarState | null) =>
  !!a && !!b && (Object.keys(a) as (keyof BarState)[]).every((k) => a[k] === b[k]);

/** Bouton d'une marque : infobulle avec son raccourci, état annoncé (`aria-pressed`). */
function MarkButton({
  editor,
  tool,
  on,
}: {
  editor: Editor;
  tool: (typeof MARK_TOOLS)[number];
  on: boolean;
}) {
  const t = useT();
  const label = t(tool.label);
  return (
    <button
      type="button"
      className={`icon-btn${on ? ' active' : ''}`}
      title={
        tool.shortcut
          ? t('common.withShortcut', { label, keys: shortcutText(tool.shortcut, t) })
          : label
      }
      aria-label={label}
      aria-pressed={on}
      onClick={() => tool.toggle(editor.chain().focus()).run()}
    >
      <tool.icon size={15} aria-hidden />
    </button>
  );
}

/** Étendue du bloc visé : rang au premier niveau, ou identifiant de bloc (n'importe où). */
function blockRange(doc: PMNode, target: BlockTarget): { from: number; to: number } | null {
  if ('index' in target) {
    if (target.index >= doc.childCount) return null;
    let pos = 0;
    for (let i = 0; i < target.index; i++) pos += doc.child(i).nodeSize;
    return { from: pos, to: pos + doc.child(target.index).nodeSize };
  }
  let range: { from: number; to: number } | null = null;
  doc.descendants((node, pos) => {
    if (range) return false;
    if (node.attrs.blockId === target.blockId) range = { from: pos, to: pos + node.nodeSize };
    return !range;
  });
  return range;
}
