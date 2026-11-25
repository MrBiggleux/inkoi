import { Check, CornerDownRight, FilePlus2 } from 'lucide-react';
import { useMemo, useState } from 'react';
import { Modal } from '@/bestiaire/Modal';
import { Select } from '@/bestiaire/Select';
import { PageIcon } from '@/components/PageIcon';
import { childrenMap } from '@/app/tree';
import { describeError, useT } from '@/i18n';
import { backend } from '@/lib/backend';
import { appendBlocks, titleFrom } from '@/lib/docAppend';
import type { PageSummary } from '@/lib/types';
import { spaceName, useSpaces } from '@/store/spaces';
import { toast } from '@/store/toasts';
import { useWorkspace } from '@/store/workspace';
import { placeAfter, removeMoved, useMoveText, type MoveTextRequest } from './moveText';

const normalize = (s: string) =>
  s
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .toLowerCase();

/** « Déplacer vers… » : monté une fois, ouvert par le menu de la sélection (`moveText.ts`). */
export function MoveTextDialog() {
  const request = useMoveText((s) => s.request);
  if (!request) return null;
  // Astuce React : une `key` par demande remet l'état de la fenêtre à zéro à chaque ouverture,
  // sans effet de « réinitialisation » (comme recréer un composant Angular avec *ngIf).
  return <Dialog key={`${request.pageId}:${request.from}:${request.to}`} request={request} />;
}

function Dialog({ request }: { request: MoveTextRequest }) {
  const t = useT();
  const close = useMoveText((s) => s.close);
  const pages = useWorkspace((s) => s.pages);
  const spaces = useSpaces((s) => s.spaces);
  const source = pages.find((p) => p.id === request.pageId);
  const [spaceId, setSpaceId] = useState(source?.spaceId ?? useSpaces.getState().current);
  const [mode, setMode] = useState<'existing' | 'new'>('existing');
  const [targetId, setTargetId] = useState<string | null>(null);
  const [query, setQuery] = useState('');
  const [title, setTitle] = useState(() => titleFrom(request.blocks));
  const [afterCurrent, setAfterCurrent] = useState(true);
  const [busy, setBusy] = useState(false);

  // Documents de l'espace choisi, dans l'ordre de l'arbre (la page d'origine exclue).
  const all = useMemo(() => {
    const result: { page: PageSummary; depth: number }[] = [];
    const children = childrenMap(pages.filter((p) => p.spaceId === spaceId));
    const walk = (parentId: string | null, depth: number) => {
      for (const p of children.get(parentId) ?? []) {
        if (p.kind === 'document' && p.id !== request.pageId) result.push({ page: p, depth });
        walk(p.id, p.kind === 'document' ? depth + 1 : depth);
      }
    };
    walk(null, 0);
    return result;
  }, [pages, spaceId, request.pageId]);
  const shown = useMemo(() => {
    const q = normalize(query.trim());
    return q
      ? all.filter((d) => normalize(d.page.title).includes(q)).map((d) => ({ ...d, depth: 0 }))
      : all;
  }, [all, query]);

  const valid = mode === 'new' ? title.trim() !== '' : !!targetId;

  const submit = async (chosen = targetId) => {
    if (busy || (mode === 'new' ? !title.trim() : !chosen)) return;
    setBusy(true);
    try {
      const workspace = useWorkspace.getState();
      let destination: { id: string; title: string };
      if (mode === 'new') {
        const place = afterCurrent ? placeAfter(workspace.pages, request.pageId) : null;
        const page = await workspace.create(
          'document',
          place?.parentId ?? null,
          { title: title.trim(), content: { type: 'doc', content: request.blocks } },
          { open: false, spaceId: place ? place.spaceId : spaceId },
        );
        if (place?.beforeId) await workspace.move(page.id, place.parentId, place.beforeId);
        destination = { id: page.id, title: page.title };
      } else {
        const page = await backend.getPage(chosen!);
        await workspace.updateContent(page.id, appendBlocks(page.content, request.blocks));
        destination = { id: page.id, title: page.title };
      }
      // Écrit ailleurs : seulement maintenant, le texte quitte la page d'origine.
      const removed = removeMoved(request);
      const name = destination.title || t('common.untitled');
      toast(
        removed
          ? t('editor.moveText.moved', { title: name })
          : t('editor.moveText.copiedOnly', { title: name }),
        removed ? 'success' : 'info',
      );
      close();
    } catch (error) {
      toast(describeError(error), 'error');
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      open
      onClose={close}
      title={t('editor.moveText.title')}
      closeLabel={t('common.close')}
      className="move-dialog move-text-dialog"
      footer={
        <>
          <button type="button" className="btn" onClick={close}>
            {t('common.kit.cancel')}
          </button>
          <button
            type="button"
            className="btn primary"
            disabled={!valid || busy}
            onClick={() => void submit()}
          >
            {t('editor.moveText.move')}
          </button>
        </>
      }
    >
      <div className="modal-body move-text-body">
        <p className="hint move-text-preview">{titleFrom(request.blocks, 140, true)}</p>
        <div className="move-text-modes" role="radiogroup" aria-label={t('editor.moveText.title')}>
          <label className="move-text-mode">
            <input
              type="radio"
              name="move-text-mode"
              checked={mode === 'existing'}
              onChange={() => setMode('existing')}
            />
            {t('editor.moveText.existing')}
          </label>
          <label className="move-text-mode">
            <input
              type="radio"
              name="move-text-mode"
              checked={mode === 'new'}
              onChange={() => setMode('new')}
            />
            {t('editor.moveText.newPage')}
          </label>
        </div>

        {mode === 'new' && (
          <>
            <label className="field full">
              <span>{t('editor.moveText.pageTitle')}</span>
              <input
                className="input"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                onKeyDown={(e) => e.key === 'Enter' && void submit()}
                autoFocus
              />
            </label>
            <label className="move-text-check">
              <input
                type="checkbox"
                checked={afterCurrent}
                onChange={(e) => setAfterCurrent(e.target.checked)}
              />
              {t('editor.moveText.afterCurrent', {
                title: source?.title || t('common.untitled'),
              })}
            </label>
          </>
        )}

        {(mode === 'existing' || !afterCurrent) && spaces.length > 1 && (
          <label className="field full">
            <span>{t('editor.moveText.space')}</span>
            <Select
              className="setting-select wide"
              aria-label={t('editor.moveText.space')}
              value={spaceId}
              options={spaces.map((s) => ({ value: s.id, label: spaceName(s) }))}
              onChange={(id) => {
                setSpaceId(id);
                setTargetId(null);
              }}
            />
          </label>
        )}

        {mode === 'existing' && (
          <>
            <input
              className="input"
              autoFocus
              aria-label={t('editor.moveText.search')}
              placeholder={t('editor.moveText.search')}
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
            <div className="destination-list" role="listbox" aria-label={t('editor.moveText.page')}>
              {shown.length === 0 && <p className="faint">{t('editor.moveText.noPages')}</p>}
              {shown.map(({ page, depth }) => (
                <button
                  type="button"
                  key={page.id}
                  role="option"
                  aria-selected={targetId === page.id}
                  className={`menu-item${targetId === page.id ? ' selected' : ''}`}
                  style={{ paddingLeft: 8 + depth * 16 }}
                  onClick={() => setTargetId(page.id)}
                  onDoubleClick={() => void submit(page.id)}
                >
                  {depth > 0 && <CornerDownRight size={12} className="faint" aria-hidden />}
                  <PageIcon kind={page.kind} icon={page.icon} size={15} />
                  <span className="label">{page.title || t('common.untitled')}</span>
                  {targetId === page.id && <Check size={14} aria-hidden />}
                </button>
              ))}
            </div>
            <p className="hint">
              <FilePlus2 size={12} aria-hidden /> {t('editor.moveText.appendHint')}
            </p>
          </>
        )}
      </div>
    </Modal>
  );
}
