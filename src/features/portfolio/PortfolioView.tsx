import { Link2, Plus, Search, StickyNote, Upload } from 'lucide-react';
import {
  useCallback,
  useMemo,
  useRef,
  useState,
  type ClipboardEvent,
  type DragEvent,
  type KeyboardEvent,
} from 'react';
import { askConfirm } from '@/bestiaire/confirm';
import { Modal } from '@/bestiaire/Modal';
import { Select } from '@/bestiaire/Select';
import { Popover } from '@/components/Popover';
import { MenuItem } from '@/components/ui';
import { describeError, useLocale, useT } from '@/i18n';
import type { Page } from '@/lib/types';
import { toast } from '@/store/toasts';
import { usePageSaver } from '@/store/workspace';
import { ItemCard } from './ItemCard';
import { itemTitle } from './labels';
import { itemsFromFiles, pickFiles } from './media';
import {
  ITEM_KINDS,
  type ItemKind,
  type PortfolioContent,
  type PortfolioItem,
  type PortfolioLayout,
  type PortfolioSort,
} from './model';
import {
  addItems,
  allTags,
  itemFromUrl,
  moveItem,
  noteItem,
  readPortfolio,
  removeItems,
  updateItem,
  visibleItems,
} from './ops';
import { Viewer } from './Viewer';
import './portfolio.css';
import { draggedFromApp } from '@/lib/dragOrigin';
import { shortcutText } from '@/lib/shortcuts';
import { EmptyState } from '@/components/Illustration';

const LAYOUTS: PortfolioLayout[] = ['masonry', 'grid', 'list'];
const SORTS: PortfolioSort[] = ['manual', 'recent', 'title', 'kind'];

/** Éléments à créer pour un texte collé ou saisi : une adresse web par ligne. */
const itemsFromText = (text: string) =>
  text
    .split(/\s+/)
    .map((line) => itemFromUrl(line.trim()))
    .filter((item): item is PortfolioItem => !!item);

/** Le texte vise-t-il un champ de saisie (où coller ou taper du texte normalement) ? */
const typing = (target: EventTarget | null) =>
  target instanceof HTMLElement && !!target.closest('input, textarea, [contenteditable="true"]');

function Editor({
  initial,
  onSave,
}: {
  initial: PortfolioContent;
  onSave: (p: PortfolioContent) => void;
}) {
  const t = useT();
  const locale = useLocale();
  const [portfolio, setPortfolio] = useState(initial);
  const current = useRef(initial);
  const [kind, setKind] = useState<ItemKind | ''>('');
  const [tag, setTag] = useState('');
  const [query, setQuery] = useState('');
  const [viewing, setViewing] = useState<number | null>(null);
  // Menu « Ajouter » : ancré sur le bouton (null : fermé).
  const [addAnchor, setAddAnchor] = useState<HTMLElement | null>(null);
  const [urlOpen, setUrlOpen] = useState(false);
  const [urlText, setUrlText] = useState('');
  const [dropping, setDropping] = useState(false);
  const [announce, setAnnounce] = useState('');
  const dragged = useRef<string | null>(null);

  const commit = useCallback(
    (update: (p: PortfolioContent) => PortfolioContent) => {
      const next = update(current.current);
      if (next === current.current) return;
      current.current = next;
      setPortfolio(next);
      onSave(next);
    },
    [onSave],
  );

  const add = useCallback(
    (items: PortfolioItem[]) => {
      if (!items.length) return;
      commit((p) => addItems(p, items));
      toast(t('portfolio.added', { count: items.length }), 'success');
    },
    [commit, t],
  );

  const addFiles = useCallback(
    async (files: File[]) => {
      if (!files.length) return;
      try {
        add(await itemsFromFiles(files));
      } catch (error) {
        toast(describeError(error), 'error');
      }
    },
    [add],
  );

  const visible = useMemo(
    () => visibleItems(portfolio, { kind: kind || null, tag: tag || null, query }, locale),
    [portfolio, kind, tag, query, locale],
  );
  const tags = useMemo(() => allTags(portfolio.items, locale), [portfolio.items, locale]);
  const reorder = portfolio.sort === 'manual';

  const open = useCallback(
    (id: string) => setViewing(visible.findIndex((i) => i.id === id)),
    [visible],
  );

  const remove = useCallback(
    async (id: string) => {
      const item = current.current.items.find((i) => i.id === id);
      if (!item) return;
      const ok = await askConfirm({
        title: t('portfolio.deleteTitle', { title: itemTitle(item, t('portfolio.untitled')) }),
        message: t('portfolio.deleteBody'),
        confirmLabel: t('portfolio.delete'),
        danger: true,
      });
      if (!ok) return;
      commit((p) => removeItems(p, [id]));
      setViewing(null);
    },
    [commit, t],
  );

  /** Alt + flèche : déplace l'élément d'un cran parmi les éléments affichés (ordre manuel). */
  const onCardKey = useCallback(
    (id: string, event: KeyboardEvent<HTMLButtonElement>) => {
      if (event.key === 'Delete') {
        event.preventDefault();
        void remove(id);
        return;
      }
      const delta = { ArrowLeft: -1, ArrowUp: -1, ArrowRight: 1, ArrowDown: 1 }[event.key];
      if (!event.altKey || !delta || !reorder) return;
      event.preventDefault();
      const position = visible.findIndex((i) => i.id === id);
      const neighbour = visible[position + delta];
      if (!neighbour) return;
      commit((p) =>
        moveItem(
          p,
          id,
          p.items.findIndex((i) => i.id === neighbour.id),
        ),
      );
      setAnnounce(t('portfolio.moved', { index: position + delta + 1 }));
      // Le focus suit la carte déplacée.
      requestAnimationFrame(() =>
        document.querySelector<HTMLElement>(`.pf-card[data-id="${CSS.escape(id)}"]`)?.focus(),
      );
    },
    [commit, remove, reorder, visible, t],
  );

  const onDropOn = useCallback(
    (target: string) => {
      const id = dragged.current;
      dragged.current = null;
      if (!id || id === target) return;
      commit((p) =>
        moveItem(
          p,
          id,
          p.items.findIndex((i) => i.id === target),
        ),
      );
    },
    [commit],
  );
  const onDragStart = useCallback((id: string) => {
    dragged.current = id;
  }, []);

  // Fichiers ou adresses déposés depuis le système ou le navigateur, jamais un glisser parti de la
  // fenêtre : l'image du visualiseur (une fenêtre en portail, dans l'arbre de la vue) tirée et
  // lâchée sur elle-même ajoutait une copie, par son adresse (`text/uri-list`, tous moteurs) ou
  // par son fichier (`Files`, que WebKit y met).
  const external = (event: DragEvent) =>
    !draggedFromApp() &&
    (event.dataTransfer.types.includes('Files') ||
      event.dataTransfer.types.includes('text/uri-list'));
  const onDragOver = (event: DragEvent) => {
    if (!external(event)) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = 'copy';
    setDropping(true);
  };
  const onDrop = (event: DragEvent) => {
    setDropping(false);
    if (!external(event)) return;
    event.preventDefault();
    const files = [...event.dataTransfer.files];
    if (files.length) void addFiles(files);
    else add(itemsFromText(event.dataTransfer.getData('text/uri-list')));
  };
  const onPaste = (event: ClipboardEvent) => {
    if (typing(event.target)) return;
    const files = [...event.clipboardData.files];
    if (files.length) {
      event.preventDefault();
      void addFiles(files);
      return;
    }
    const items = itemsFromText(event.clipboardData.getData('text/plain'));
    if (items.length) {
      event.preventDefault();
      add(items);
    }
  };

  const submitUrls = () => {
    const items = itemsFromText(urlText);
    if (!items.length) {
      toast(t('portfolio.urlInvalid'), 'error');
      return;
    }
    add(items);
    setUrlOpen(false);
    setUrlText('');
  };

  const addNote = () => {
    const note = noteItem('');
    commit((p) => addItems(p, [note]));
    setKind('');
    setTag('');
    setQuery('');
    requestAnimationFrame(() => setViewing(0));
  };

  return (
    <div
      className={`pf${dropping ? ' dropping' : ''}`}
      onDragOver={onDragOver}
      onDragLeave={(e) => e.currentTarget === e.target && setDropping(false)}
      onDrop={onDrop}
      onPaste={onPaste}
    >
      <div className="pf-toolbar" role="toolbar" aria-label={t('portfolio.layout')}>
        <button
          type="button"
          className="btn primary"
          aria-haspopup="menu"
          aria-expanded={!!addAnchor}
          onClick={(e) => setAddAnchor(addAnchor ? null : e.currentTarget)}
        >
          <Plus size={15} aria-hidden /> {t('portfolio.add')}
        </button>
        {addAnchor && (
          <Popover anchor={addAnchor} onClose={() => setAddAnchor(null)} placement="bottom-start">
            <MenuItem
              icon={<Upload size={15} />}
              label={t('portfolio.addFiles')}
              onClick={() => {
                setAddAnchor(null);
                void pickFiles().then(addFiles);
              }}
            />
            <MenuItem
              icon={<Link2 size={15} />}
              label={t('portfolio.addUrl')}
              onClick={() => {
                setAddAnchor(null);
                setUrlOpen(true);
              }}
            />
            <MenuItem
              icon={<StickyNote size={15} />}
              label={t('portfolio.addNote')}
              onClick={() => {
                setAddAnchor(null);
                addNote();
              }}
            />
          </Popover>
        )}
        <label className="pf-search">
          <Search size={14} aria-hidden />
          <input
            type="search"
            className="input"
            placeholder={t('portfolio.search')}
            aria-label={t('portfolio.search')}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
        </label>
        <div className="pf-chips" role="group" aria-label={t('portfolio.filterKind')}>
          {(['', ...ITEM_KINDS] as const).map((k) => (
            <button
              key={k || 'all'}
              type="button"
              className={`pf-chip${kind === k ? ' on' : ''}`}
              aria-pressed={kind === k}
              onClick={() => setKind(k)}
            >
              {t(`portfolio.filters.${k || 'all'}`)}
            </button>
          ))}
        </div>
        <span className="spacer" />
        {tags.length > 0 && (
          <Select
            aria-label={t('portfolio.filterTag')}
            value={tag}
            options={[
              { value: '', label: t('portfolio.allTags') },
              ...tags.map((v) => ({ value: v, label: v })),
            ]}
            onChange={setTag}
          />
        )}
        <Select<PortfolioSort>
          aria-label={t('portfolio.sort')}
          value={portfolio.sort}
          options={SORTS.map((s) => ({ value: s, label: t(`portfolio.sorts.${s}`) }))}
          onChange={(sort) => commit((p) => ({ ...p, sort }))}
        />
        <Select<PortfolioLayout>
          aria-label={t('portfolio.layout')}
          value={portfolio.layout}
          options={LAYOUTS.map((l) => ({ value: l, label: t(`portfolio.layouts.${l}`) }))}
          onChange={(layout) => commit((p) => ({ ...p, layout }))}
        />
      </div>
      <p className="pf-status faint">
        {t('portfolio.count', { count: visible.length })}
        {reorder && visible.length > 1 && ` · ${t('portfolio.reorderHint')}`}
      </p>
      {portfolio.items.length === 0 ? (
        <EmptyState
          kind="portfolio"
          title={t('portfolio.empty')}
          hint={t('portfolio.emptyHint', { keys: shortcutText('paste', t) })}
        />
      ) : visible.length === 0 ? (
        <EmptyState kind="search" compact title={t('portfolio.noMatch')} />
      ) : (
        <div className={`pf-items layout-${portfolio.layout}`}>
          {visible.map((item) => (
            <ItemCard
              key={item.id}
              item={item}
              reorder={reorder}
              onOpen={open}
              onKeyDown={onCardKey}
              onDragStart={onDragStart}
              onDropOn={onDropOn}
            />
          ))}
        </div>
      )}
      {dropping && (
        <div className="pf-drop" aria-hidden>
          <Upload size={28} /> {t('portfolio.dropHere')}
        </div>
      )}
      <span className="pf-live" aria-live="polite">
        {announce}
      </span>
      <Viewer
        items={visible}
        index={viewing}
        readOnly={false}
        onIndex={setViewing}
        onChange={(id, patch) => commit((p) => updateItem(p, id, patch))}
        onDelete={(id) => void remove(id)}
      />
      <Modal
        open={urlOpen}
        onClose={() => setUrlOpen(false)}
        title={t('portfolio.urlTitle')}
        closeLabel={t('common.close')}
        width={520}
        footer={
          <button type="button" className="btn primary" onClick={submitUrls}>
            {t('portfolio.add')}
          </button>
        }
      >
        <div className="modal-body">
          <label className="field">
            <span>{t('portfolio.urlLabel')}</span>
            <textarea
              className="input"
              rows={3}
              autoFocus
              placeholder="https://"
              value={urlText}
              onChange={(e) => setUrlText(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.shiftKey) {
                  e.preventDefault();
                  submitUrls();
                }
              }}
            />
          </label>
          <p className="faint">{t('portfolio.urlHint')}</p>
        </div>
      </Modal>
    </div>
  );
}

/** Page Portfolio : collection d'images, vidéos, liens, fichiers et notes. */
export function PortfolioView({ page }: { page: Page }) {
  const t = useT();
  const read = useMemo(() => readPortfolio(page.content), [page.content]);
  const save = usePageSaver<PortfolioContent>(page, 400);
  // Version plus récente ou contenu illisible : rien n'est remplacé.
  if (!read.ok)
    return (
      <p className={`pf-message${read.reason === 'invalid' ? ' error' : ''}`} role="alert">
        {t(read.reason === 'invalid' ? 'portfolio.invalid' : 'portfolio.newer')}
      </p>
    );
  return <Editor initial={read.portfolio} onSave={save} />;
}
