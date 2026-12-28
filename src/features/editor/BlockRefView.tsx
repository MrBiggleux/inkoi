/** Vue des blocs « Citation de bloc » et « Bloc synchronisé » (#21, nœud : `blockRef.tsx`). */
import { NodeViewWrapper, type ReactNodeViewProps } from '@tiptap/react';
import { ArrowLeft, ExternalLink, Quote, RefreshCw } from 'lucide-react';
import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { PageIcon } from '@/components/PageIcon';
import { isLockedJournal } from '@/features/ai/chat';
import { describeError, useT, type MessageKey } from '@/i18n';
import { backend } from '@/lib/backend';
import type { PageSummary } from '@/lib/types';
import { useLibrary } from '@/store/library';
import { openBlock } from '@/store/searchTarget';
import { toast } from '@/store/toasts';
import { useWorkspace } from '@/store/workspace';
import {
  citableBlocks,
  citedFragment,
  ensureBlockId,
  findBlock,
  type CitableBlock,
} from './blockRefs';
import { InlinePagePicker, pickerKeys } from './InlinePagePicker';
import { currentPageId } from './pageLinks';
import { opener } from '@/app/pageOpener';
import { foldedIncludes, foldQuery } from '@/lib/fold';

const CitedContent = lazy(() => import('./CitedContent'));

/** Nom d'un bloc sans texte (image, tableau…) dans la liste du choix. */
const TYPE_LABELS: Partial<Record<string, MessageKey>> = {
  image: 'editor.blockRef.types.image',
  table: 'editor.blockRef.types.table',
  codeBlock: 'editor.blockRef.types.code',
  callout: 'editor.blockRef.types.callout',
  diagram: 'editor.blockRef.types.diagram',
  mermaid: 'editor.blockRef.types.diagram',
  drawing: 'editor.blockRef.types.drawing',
};

/** Blocs de la page choisie, filtrables ; un clic cite le bloc (et lui pose un identifiant). */
function BlockPicker({
  title,
  content,
  onPick,
  onBack,
}: {
  title: string;
  content: unknown;
  onPick: (block: CitableBlock) => void;
  onBack: () => void;
}) {
  const t = useT();
  const [query, setQuery] = useState('');
  const blocks = useMemo(() => citableBlocks(content), [content]);
  const shown = useMemo(() => {
    const q = foldQuery(query);
    return blocks.filter((b) => foldedIncludes(b.text, q)).slice(0, 60);
  }, [blocks, query]);
  const label = (b: CitableBlock) => {
    const key = TYPE_LABELS[b.type];
    return b.text || (key ? t(key) : '');
  };
  // Le focus suit l'étape : dans le filtre, ou sur le premier bloc quand la page en a peu.
  // Astuce React : `autoFocus` ne vaut que pour un champ ; une `ref` et un effet au montage
  // donnent le focus à n'importe quel élément.
  const root = useRef<HTMLDivElement>(null);
  useEffect(() => {
    root.current?.querySelector<HTMLElement>('input, .menu-item')?.focus();
  }, []);
  return (
    <div ref={root} className="block-ref-picker" onKeyDown={(e) => pickerKeys(e, onBack)}>
      <div className="block-ref-step">
        <button
          type="button"
          className="icon-btn"
          aria-label={t('editor.blockRef.otherPage')}
          title={t('editor.blockRef.otherPage')}
          onClick={onBack}
        >
          <ArrowLeft size={15} />
        </button>
        <span>{t('editor.blockRef.chooseBlock', { title })}</span>
      </div>
      {blocks.length > 8 && (
        <input
          className="input"
          value={query}
          placeholder={t('editor.blockRef.searchBlock')}
          aria-label={t('editor.blockRef.searchBlock')}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={(e) => {
            // Comme le choix de la page : Entrée prend le premier bloc affiché.
            if (e.key === 'Enter' && shown[0]) {
              e.preventDefault();
              onPick(shown[0]);
            }
          }}
        />
      )}
      {shown.length === 0 ? (
        <p className="hint">{t('editor.blockRef.noBlock')}</p>
      ) : (
        <div className="block-ref-choices" role="list">
          {shown.map((b) => (
            <button
              key={b.path.join('.')}
              type="button"
              role="listitem"
              className="menu-item"
              style={{ paddingInlineStart: `${8 + b.depth * 16}px` }}
              onClick={() => onPick(b)}
            >
              <span className={`block-ref-choice-text${b.text ? '' : ' faint'}`}>{label(b)}</span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

export function BlockRefView({
  node,
  updateAttributes,
  deleteNode,
  editor,
  selected,
}: ReactNodeViewProps) {
  const t = useT();
  const pageId = node.attrs.pageId as string | null;
  const blockId = node.attrs.blockId as string | null;
  const synced = node.attrs.mode === 'synced';
  const editable = editor.isEditable;
  const summary = useWorkspace((s) => s.pages.find((p) => p.id === pageId));
  const revision = useWorkspace((s) => (pageId ? (s.revisions[pageId] ?? 0) : 0));
  const locked = useLibrary((s) =>
    pageId ? isLockedJournal(s.metas.get(pageId)?.appearance) : false,
  );
  // Pages citables : documents, sauf la page en cours et les entrées d'un journal verrouillé.
  const metas = useLibrary((s) => s.metas);
  const currentId = currentPageId(editor);
  const citable = useCallback(
    (p: PageSummary) =>
      p.kind === 'document' && p.id !== currentId && !isLockedJournal(metas.get(p.id)?.appearance),
    [metas, currentId],
  );
  const [content, setContent] = useState<unknown>(undefined);
  const [busy, setBusy] = useState(false);

  // La page source est relue quand elle change (révision, date de modification) : le bloc suit.
  useEffect(() => {
    if (!pageId || locked) return;
    let cancelled = false;
    void backend.getPage(pageId).then(
      (p) => !cancelled && setContent(p.content),
      () => !cancelled && setContent(null),
    );
    return () => {
      cancelled = true;
    };
  }, [pageId, revision, summary?.updatedAt, locked]);

  const block = useMemo(
    () => (blockId && content ? findBlock(content, blockId) : null),
    [content, blockId],
  );
  const fragment = useMemo(() => (block ? citedFragment(block) : null), [block]);
  const title = summary ? summary.title || t('common.untitled') : t('editor.blockRef.deleted');

  const pick = async (choice: CitableBlock) => {
    if (!pageId || busy) return;
    const result = ensureBlockId(content, choice.path);
    if (!result) return;
    setBusy(true);
    try {
      // Premier renvoi vers ce bloc : son identifiant est enregistré dans sa page (même voie que
      // les cases cochées depuis le panneau Tâches ; un éditeur ouvert sur elle se recharge).
      if (result.changed) {
        await useWorkspace.getState().updateContent(pageId, result.content);
        setContent(result.content);
      }
      updateAttributes({ blockId: result.blockId });
      // Le choix se referme : le focus revient au texte, il ne retombe pas sur la page.
      editor.commands.focus();
    } catch (error) {
      toast(describeError(error), 'error');
    } finally {
      setBusy(false);
    }
  };

  if (!pageId)
    return (
      <NodeViewWrapper className="block-ref picking" contentEditable={false}>
        <InlinePagePicker
          accept={citable}
          label={t('editor.blockRef.choosePage')}
          none={t('editor.blockRef.noPage')}
          onPick={(id) => updateAttributes({ pageId: id, blockId: null })}
          onCancel={() => {
            deleteNode();
            editor.commands.focus();
          }}
        />
      </NodeViewWrapper>
    );

  if (!blockId)
    return (
      <NodeViewWrapper className="block-ref picking" contentEditable={false} aria-busy={busy}>
        {content === undefined ? (
          <p className="hint">{t('editor.blockRef.loading')}</p>
        ) : (
          <BlockPicker
            title={title}
            content={content}
            onPick={(b) => void pick(b)}
            onBack={() => updateAttributes({ pageId: null })}
          />
        )}
      </NodeViewWrapper>
    );

  const missing = locked
    ? t('editor.blockRef.locked')
    : content !== undefined && !fragment
      ? summary
        ? t('editor.blockRef.missing', { title })
        : t('editor.blockRef.deleted')
      : null;

  return (
    <NodeViewWrapper
      className={`block-ref ${synced ? 'synced' : 'quote'}${selected ? ' is-selected' : ''}`}
      contentEditable={false}
    >
      {fragment && !locked && (
        <Suspense fallback={<p className="hint">{t('editor.blockRef.loading')}</p>}>
          <CitedContent pageId={pageId} content={fragment} />
        </Suspense>
      )}
      {missing && <p className="hint block-ref-missing">{missing}</p>}
      <div className="block-ref-source">
        {synced ? <RefreshCw size={13} aria-hidden /> : <Quote size={13} aria-hidden />}
        <button
          type="button"
          className="block-ref-link"
          disabled={!summary}
          title={t('editor.blockRef.open')}
          {...opener((newTab) => openBlock(pageId, blockId, newTab))}
        >
          {summary && <PageIcon kind={summary.kind} icon={summary.icon} size={14} />}
          {synced ? t('editor.blockRef.syncedFrom', { title }) : title}
          {summary && <ExternalLink size={12} aria-hidden />}
        </button>
        <span className="spacer" />
        {editable &&
          (missing && !locked ? (
            <button
              type="button"
              className="btn small ghost"
              onClick={() => updateAttributes({ blockId: null })}
            >
              {t('editor.blockRef.chooseAgain')}
            </button>
          ) : (
            <button
              type="button"
              className="btn small ghost"
              onClick={() => updateAttributes({ mode: synced ? 'quote' : 'synced' })}
            >
              {t(synced ? 'editor.blockRef.showQuote' : 'editor.blockRef.showSynced')}
            </button>
          ))}
      </div>
    </NodeViewWrapper>
  );
}
