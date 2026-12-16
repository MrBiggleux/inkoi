import { useVirtualizer } from '@tanstack/react-virtual';
import { Hourglass, ImagePlus, Loader2, Pencil, Trash2, X } from 'lucide-react';
import {
  memo,
  useCallback,
  useDeferredValue,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
} from 'react';
import { askConfirm } from '@/bestiaire/confirm';
import { Modal } from '@/bestiaire/Modal';
import { Combobox, Select } from '@/bestiaire/Select';
import { useGridKeys } from '@/features/library/useGridKeys';
import { useLocale, useT } from '@/i18n';
import { formatFileSize } from '@/lib/attachments';
import { foldTerms, foldText } from '@/lib/fold';
import { useAttachmentAddress, useAttachmentArrivals } from '@/lib/useAttachmentUrl';
import { MAX_LIBRARY_IMAGES, useDecorLibrary, type LibraryImage } from '@/store/decorLibrary';
import { toast } from '@/store/toasts';
import {
  cleanCollectionName,
  collectionsOf,
  estimatePrepared,
  filterLibrary,
  indexLibrary,
  LOOSE,
  MAX_NAME,
  type ImportGroup,
} from './collections';
import { importSingle, useDecorImport } from './importJob';

/** Ce que le sélecteur de fichiers propose : des images, ou des zips d'images. */
const ACCEPT =
  'image/png,image/jpeg,image/webp,image/svg+xml,.svg,.zip,application/zip,application/x-zip-compressed';

/** Grille : largeur minimale d'une vignette, hauteur d'une rangée et écart (px). */
const TILE_WIDTH = 96;
const TILE_HEIGHT = 116;
const GAP = 10;

const isZip = (file: File) => file.name.toLowerCase().endsWith('.zip') || /zip/.test(file.type);

/**
 * « Mes images » du sélecteur de décorations (#92, #663) : la bibliothèque rangée en
 * collections, filtrée par étiquette et par recherche, dans une grille virtualisée ; l'import
 * d'une image, de plusieurs ou de zips entiers, avec son aperçu et son avancement.
 */
export function ImageLibrary({ onChoose }: { onChoose: (id: string) => void }) {
  const phase = useDecorImport((s) => s.phase);
  // Aperçu abandonné avec la fenêtre : rien n'a encore été importé. Un import lancé, lui,
  // continue sans le sélecteur.
  useEffect(() => {
    return () => useDecorImport.getState().dismiss();
  }, []);
  // Après l'aperçu, le focus va au champ de recherche : il ne retombe pas sur la page (le
  // bouton d'import, lui, est éteint pendant un import).
  const [returning, setReturning] = useState(false);
  if (phase === 'preview') return <ImportPreview onLeave={() => setReturning(true)} />;
  return (
    <>
      {phase === 'running' && <ImportProgress />}
      <LibraryBrowser onChoose={onChoose} focusSearch={returning} />
    </>
  );
}

/* ── Bibliothèque ────────────────────────────────────────────────────── */

function LibraryBrowser(props: { onChoose: (id: string) => void; focusSearch: boolean }) {
  const t = useT();
  const locale = useLocale();
  const images = useDecorLibrary((s) => s.images);
  const phase = useDecorImport((s) => s.phase);
  const report = useDecorImport((s) => s.report);
  const [collection, setCollection] = useState<string | null>(null);
  const [tags, setTags] = useState<string[]>([]);
  const [query, setQuery] = useState('');
  const [renaming, setRenaming] = useState(false);
  const [busy, setBusy] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const search = useRef<HTMLInputElement>(null);

  // Astuce React : `useDeferredValue` laisse la frappe passer devant le filtre. Le champ suit
  // chaque touche ; la grille se met à jour dès que le navigateur a un instant.
  const deferredQuery = useDeferredValue(query);
  const index = useMemo(() => indexLibrary(images), [images]);
  const { collections, loose } = useMemo(() => collectionsOf(images, locale), [images, locale]);
  // Une collection retirée ou renommée entre-temps : on revient à toute la bibliothèque.
  const current =
    collection !== null && collection !== LOOSE && !collections.some((c) => c.name === collection)
      ? null
      : collection;
  const filtered = useMemo(
    () => filterLibrary(index, { collection: current, tags, query: deferredQuery }, locale),
    [index, current, tags, deferredQuery, locale],
  );

  const { focusSearch } = props;
  useEffect(() => {
    if (focusSearch) search.current?.focus();
  }, [focusSearch]);

  // Un import vient de finir : sa collection est montrée. Astuce React : un état qui suit une
  // autre valeur s'ajuste pendant le rendu (on garde ce qu'on a déjà vu), pas dans un effet, qui
  // dessinerait d'abord l'ancien filtre.
  const [seen, setSeen] = useState(report);
  if (report !== seen) {
    setSeen(report);
    if (report?.added) {
      setCollection(report.collection);
      setTags([]);
      setQuery('');
    }
  }
  useEffect(() => {
    if (report) useDecorImport.getState().clearReport();
  }, [report]);

  const pick = (value: string | null) => {
    setCollection(value);
    setTags([]);
  };

  const { onChoose } = props;
  const importFiles = async (files: File[]) => {
    if (!files.length) return;
    // Une image seule : gardée hors collection et posée aussitôt, comme avant.
    if (files.length === 1 && !isZip(files[0])) {
      setBusy(true);
      try {
        onChoose(await importSingle(files[0], t('decor.types.image')));
      } catch (error) {
        toast(
          error instanceof Error && error.message === 'full'
            ? t('decor.library.full', { max: MAX_LIBRARY_IMAGES })
            : t('decor.importFailed'),
          'error',
        );
      } finally {
        setBusy(false);
      }
      return;
    }
    await useDecorImport.getState().choose(files);
  };

  const remove = useCallback((id: string) => useDecorLibrary.getState().remove(id), []);
  const removeCollection = async (name: string, count: number) => {
    const ok = await askConfirm({
      title: t('decor.library.removeCollectionTitle', { name }),
      message: t('decor.library.removeCollectionMessage', { count }),
      confirmLabel: t('decor.library.removeCollectionConfirm'),
      danger: true,
    });
    if (!ok) return;
    useDecorLibrary.getState().removeCollection(name);
    pick(null);
    search.current?.focus();
  };

  const named = current !== null && current !== LOOSE ? current : null;
  const working = busy || phase === 'scanning';
  return (
    <div className="decor-import">
      <div className="decor-library-bar">
        <input
          ref={search}
          className="input decor-library-search"
          type="search"
          value={query}
          placeholder={t('decor.library.search')}
          aria-label={t('decor.library.search')}
          onChange={(event) => setQuery(event.target.value)}
        />
        {collections.length > 0 && (
          <div className="decor-library-scope">
            <Select
              aria-label={t('decor.library.collection')}
              className="decor-library-collection"
              value={current === null ? 'all' : current === LOOSE ? 'loose' : `c:${current}`}
              options={[
                { value: 'all', label: t('decor.library.all', { count: images.length }) },
                ...(loose
                  ? [{ value: 'loose', label: t('decor.library.loose', { count: loose }) }]
                  : []),
                ...collections.map((c) => ({
                  value: `c:${c.name}`,
                  label: t('decor.library.collectionOption', { name: c.name, count: c.count }),
                })),
              ]}
              onChange={(value) =>
                pick(value === 'all' ? null : value === 'loose' ? LOOSE : value.slice(2))
              }
            />
            {named && (
              <>
                <button
                  type="button"
                  className="icon-btn"
                  aria-label={t('decor.library.rename', { name: named })}
                  title={t('decor.library.rename', { name: named })}
                  onClick={() => setRenaming(true)}
                >
                  <Pencil size={15} aria-hidden />
                </button>
                <button
                  type="button"
                  className="icon-btn"
                  aria-label={t('decor.library.removeCollection', { name: named })}
                  title={t('decor.library.removeCollection', { name: named })}
                  onClick={() =>
                    void removeCollection(
                      named,
                      collections.find((c) => c.name === named)?.count ?? 0,
                    )
                  }
                >
                  <Trash2 size={15} aria-hidden />
                </button>
              </>
            )}
          </div>
        )}
        <button
          type="button"
          className="btn primary decor-library-import"
          disabled={working || phase === 'running'}
          aria-busy={working}
          title={t('decor.importHint')}
          onClick={() => input.current?.click()}
        >
          {working ? (
            <Loader2 size={15} className="spin" aria-hidden />
          ) : (
            <ImagePlus size={15} aria-hidden />
          )}{' '}
          {phase === 'scanning' ? t('decor.importing.scanning') : t('decor.import')}
        </button>
        <input
          ref={input}
          type="file"
          hidden
          multiple
          accept={ACCEPT}
          onChange={(event) => {
            const files = Array.from(event.target.files ?? []);
            event.target.value = '';
            void importFiles(files);
          }}
        />
      </div>
      {filtered.tags.length > 0 && (
        <div className="decor-library-tags" role="group" aria-label={t('decor.library.tags')}>
          {filtered.tags.map((tag) => {
            const on = tags.includes(tag.key);
            return (
              <button
                key={tag.key}
                type="button"
                className={`chip${on ? ' on' : ''}`}
                aria-pressed={on}
                onClick={() =>
                  setTags(on ? tags.filter((key) => key !== tag.key) : [...tags, tag.key])
                }
              >
                {tag.label} <span className="decor-library-tag-count">{tag.count}</span>
              </button>
            );
          })}
        </div>
      )}
      {images.length === 0 ? (
        <p className="hint">{t('decor.library.empty')}</p>
      ) : (
        <>
          {images.length > MAX_LIBRARY_IMAGES && (
            <p className="muted" role="status">
              {t('decor.library.over', { count: images.length, max: MAX_LIBRARY_IMAGES })}
            </p>
          )}
          <p className="muted decor-library-count" aria-live="polite">
            {filtered.images.length
              ? t('decor.library.count', { count: filtered.images.length })
              : t('decor.library.noMatch')}
          </p>
          <LibraryGrid
            images={filtered.images}
            onChoose={onChoose}
            onRemove={remove}
            onEmptied={() => search.current?.focus()}
          />
        </>
      )}
      {renaming && named && (
        <RenameDialog
          name={named}
          onClose={() => setRenaming(false)}
          onRename={(next) => {
            useDecorLibrary.getState().renameCollection(named, next);
            pick(cleanCollectionName(next) || named);
          }}
        />
      )}
    </div>
  );
}

/** Colonnes qui tiennent dans la largeur de la grille. */
const columnsFor = (width: number) => Math.max(2, Math.floor((width + GAP) / (TILE_WIDTH + GAP)));

/**
 * Grille virtualisée : seules les rangées visibles sont montées, 5 000 images ou 50. Une seule
 * vignette est dans l'ordre de tabulation ; les flèches, Origine, Fin et Page passent de l'une à
 * l'autre, Entrée pose l'image, Suppr la retire de la bibliothèque.
 */
function LibraryGrid(props: {
  images: LibraryImage[];
  onChoose: (id: string) => void;
  onRemove: (id: string) => void;
  /** La dernière image vient d'être retirée au clavier : le focus doit aller ailleurs. */
  onEmptied: () => void;
}) {
  const { images, onChoose, onRemove, onEmptied } = props;
  const scroller = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  // Astuce React : `useLayoutEffect` mesure avant le premier dessin, la grille n'apparaît pas
  // d'abord sur deux colonnes.
  useLayoutEffect(() => {
    const element = scroller.current;
    if (!element) return;
    const measure = () => setWidth(element.clientWidth);
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, []);
  const columns = columnsFor(width || 560);
  const rows = Math.ceil(images.length / columns);
  const virtualizer = useVirtualizer({
    count: rows,
    getScrollElement: () => scroller.current,
    estimateSize: () => TILE_HEIGHT + GAP,
    overscan: 3,
  });
  const keys = useGridKeys(images.length, columns, (index) =>
    virtualizer.scrollToIndex(Math.floor(index / columns), { align: 'auto' }),
  );

  const removeByKey = useCallback(
    (index: number, id: string) => {
      const root = scroller.current;
      const last = images.length - 1;
      onRemove(id);
      if (last === 0) return onEmptied();
      // La vignette qui prend sa place (ou la précédente, pour la dernière) reçoit le focus.
      const next = Math.min(index, last - 1);
      requestAnimationFrame(() =>
        root?.querySelector<HTMLElement>(`[data-index="${next}"]`)?.focus(),
      );
    },
    [images.length, onRemove, onEmptied],
  );

  return (
    <div ref={scroller} className="decor-library-scroll">
      <div
        className="decor-library-grid"
        role="grid"
        aria-rowcount={rows}
        aria-colcount={columns}
        style={{ height: virtualizer.getTotalSize() }}
        onKeyDown={keys.onKeyDown}
        onFocus={(event) => {
          const index = Number((event.target as HTMLElement).dataset.index);
          if (Number.isInteger(index)) keys.setFocus(index);
        }}
      >
        {virtualizer.getVirtualItems().map((row) => (
          <div
            key={row.key}
            className="decor-library-row"
            role="row"
            aria-rowindex={row.index + 1}
            style={{
              transform: `translateY(${row.start}px)`,
              gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))`,
            }}
          >
            {images.slice(row.index * columns, row.index * columns + columns).map((image, i) => {
              const index = row.index * columns + i;
              return (
                <LibraryTile
                  key={image.id}
                  image={image}
                  index={index}
                  tabbable={index === keys.current}
                  onChoose={onChoose}
                  onRemove={onRemove}
                  onRemoveKey={removeByKey}
                />
              );
            })}
          </div>
        ))}
      </div>
    </div>
  );
}

/** Une image de la bibliothèque. Astuce React : `memo` et des props stables, le défilement ne redessine que les rangées qui entrent. */
const LibraryTile = memo(function LibraryTile(props: {
  image: LibraryImage;
  index: number;
  tabbable: boolean;
  onChoose: (id: string) => void;
  onRemove: (id: string) => void;
  onRemoveKey: (index: number, id: string) => void;
}) {
  const t = useT();
  const { image, index } = props;
  const label = t('decor.library.remove', { name: image.name });
  const thumb = useLibraryThumb(image.id);
  // Pas encore arrivée d'un autre appareil (#665) : montrée, jamais retirée, pas encore posable.
  const title = thumb.pending ? t('decor.library.pendingTitle', { name: image.name }) : image.name;
  const onKeyDown = (event: KeyboardEvent<HTMLButtonElement>) => {
    if (event.key !== 'Delete' && event.key !== 'Backspace') return;
    event.preventDefault();
    props.onRemoveKey(index, image.id);
  };
  return (
    <div className="decor-library-item" role="gridcell">
      <button
        type="button"
        className="decor-choice"
        data-index={index}
        tabIndex={props.tabbable ? 0 : -1}
        title={title}
        aria-label={thumb.pending ? title : undefined}
        aria-disabled={thumb.pending || undefined}
        aria-keyshortcuts="Delete"
        onClick={() => {
          if (!thumb.pending) props.onChoose(image.id);
        }}
        onKeyDown={onKeyDown}
      >
        {thumb.pending ? (
          <span className="decor-art decor-art-pending">
            <Hourglass size={18} aria-hidden />
          </span>
        ) : thumb.url ? (
          <img
            key={thumb.arrived}
            className="decor-art"
            src={thumb.url}
            alt=""
            draggable={false}
            decoding="async"
            onError={thumb.onError}
          />
        ) : (
          <span className="decor-art" />
        )}
        <span>{image.name}</span>
      </button>
      {/* Hors de l'ordre de tabulation : au clavier, Suppr sur la vignette fait de même. */}
      <button
        type="button"
        className="icon-btn small decor-library-remove"
        tabIndex={-1}
        aria-label={label}
        title={label}
        onClick={() => props.onRemove(image.id)}
      >
        <X size={12} aria-hidden />
      </button>
    </div>
  );
});

/**
 * Vignette d'une image de « Mes images » (pièce jointe, affichée par `<img>`). Une image reçue
 * d'un autre appareil peut arriver dans la liste avant son fichier (#665) : le moteur ne donne pas
 * d'adresse, ou le webview ne lit rien à celle-ci. Elle est alors « en attente », et la vignette
 * se recharge à chaque arrivée de pièces jointes.
 *
 * Astuce React : l'échec est gardé avec l'adresse et le rang d'arrivée qui l'ont vu ; une arrivée
 * suivante le rend caduc sans effet ni remise à zéro, et `key` remonte l'`<img>` pour qu'il
 * redemande le fichier.
 */
function useLibraryThumb(id: string) {
  const address = useAttachmentAddress(id);
  const arrived = useAttachmentArrivals();
  const [broken, setBroken] = useState<{ url: string; arrived: number } | null>(null);
  const url = address.url;
  const pending = address.failed || (!!url && broken?.url === url && broken.arrived === arrived);
  const onError = useCallback(() => {
    if (url) setBroken({ url, arrived });
  }, [url, arrived]);
  return { url, pending, arrived, onError };
}

function RenameDialog(props: {
  name: string;
  onClose: () => void;
  onRename: (name: string) => void;
}) {
  const t = useT();
  const [name, setName] = useState(props.name);
  const valid = cleanCollectionName(name).length > 0;
  const confirm = () => {
    if (!valid) return;
    props.onRename(name);
    props.onClose();
  };
  return (
    <Modal
      open
      onClose={props.onClose}
      title={t('decor.library.renameTitle')}
      width={420}
      footer={
        <>
          <button type="button" className="btn" onClick={props.onClose}>
            {t('decor.importing.cancel')}
          </button>
          <button type="button" className="btn primary" disabled={!valid} onClick={confirm}>
            {t('decor.library.renameConfirm')}
          </button>
        </>
      }
    >
      <div className="modal-body">
        <label className="field">
          <span>{t('decor.library.renameLabel')}</span>
          <input
            className="input"
            data-autofocus
            value={name}
            maxLength={MAX_NAME}
            onChange={(event) => setName(event.target.value)}
            onKeyDown={(event) => event.key === 'Enter' && confirm()}
          />
        </label>
      </div>
    </Modal>
  );
}

/* ── Import ──────────────────────────────────────────────────────────── */

/** Avancement d'un import en cours, au-dessus de la bibliothèque qui reste utilisable. */
function ImportProgress() {
  const t = useT();
  const progress = useDecorImport((s) => s.progress);
  const cancelling = useDecorImport((s) => s.cancelling);
  const label = t('decor.importing.progress', { done: progress.done, total: progress.total });
  return (
    <div className="decor-import-progress">
      <p>{label}</p>
      <progress max={progress.total || 1} value={progress.done} aria-label={label} />
      <button
        type="button"
        className="btn small"
        disabled={cancelling}
        onClick={() => useDecorImport.getState().cancel()}
      >
        {cancelling ? t('decor.importing.stopping') : t('decor.importing.stop')}
      </button>
    </div>
  );
}

/** Nom d'un dossier de l'aperçu. */
function groupLabel(group: ImportGroup, t: ReturnType<typeof useT>) {
  if (group.folder) return group.folder;
  return group.archive ? t('decor.importing.root') : t('decor.importing.files');
}

/**
 * Aperçu avant d'importer : les dossiers trouvés, leur nombre d'images, chacun cochable (les
 * planches probables sont décochées d'office), le nom de la collection, le nombre d'images
 * retenues et la place qu'elles prendront. Reste utilisable avec des centaines de dossiers :
 * recherche, tout cocher, tout décocher.
 */
function ImportPreview({ onLeave }: { onLeave: () => void }) {
  const t = useT();
  const locale = useLocale();
  const plan = useDecorImport((s) => s.plan)!;
  const estimate = useDecorImport((s) => s.estimate);
  const images = useDecorLibrary((s) => s.images);
  const [name, setName] = useState(plan.name);
  const [filter, setFilter] = useState('');
  const [checked, setChecked] = useState(
    () => new Set(plan.groups.filter((group) => !group.sheets).map((group) => group.id)),
  );
  const existing = useMemo(
    () => collectionsOf(images, locale).collections.map((c) => c.name),
    [images, locale],
  );
  const searchable = useMemo(
    () =>
      plan.groups.map((group) =>
        foldText([group.archive ?? '', group.folder, ...group.tags].join(' ')),
      ),
    [plan],
  );
  const words = foldTerms(filter);
  const shown = plan.groups.filter((_, i) => words.every((word) => searchable[i].includes(word)));
  const archives = new Set(plan.groups.map((group) => group.archive)).size;

  const chosen = plan.groups.filter((group) => checked.has(group.id));
  const count = chosen.reduce((sum, group) => sum + group.images.length, 0);
  const room = Math.max(0, MAX_LIBRARY_IMAGES - images.length);
  const size = useMemo(() => {
    if (!estimate?.length) return null;
    let total = 0;
    for (const group of plan.groups)
      if (checked.has(group.id))
        for (const index of group.images)
          total += estimatePrepared(estimate, plan.sources[index].size);
    return total;
  }, [estimate, plan, checked]);

  const toggle = (id: string) =>
    setChecked((before) => {
      const next = new Set(before);
      if (!next.delete(id)) next.add(id);
      return next;
    });
  const setShown = (on: boolean) =>
    setChecked((before) => {
      const next = new Set(before);
      for (const group of shown)
        if (on) next.add(group.id);
        else next.delete(group.id);
      return next;
    });
  const leave = () => {
    onLeave();
    useDecorImport.getState().dismiss();
  };
  const valid = count > 0 && count <= room && cleanCollectionName(name).length > 0;
  const start = () => {
    if (!valid) return;
    onLeave();
    void useDecorImport.getState().start([...checked], name);
  };

  const notes = [
    ...plan.refused.map((file) => t(`decor.importing.refused.${file.code}`, { name: file.name })),
    ...(plan.tooLarge ? [t('decor.importing.tooLarge', { count: plan.tooLarge })] : []),
    ...(plan.ignored ? [t('decor.importing.ignored', { count: plan.ignored })] : []),
  ];

  return (
    <div className="decor-import decor-import-preview">
      <div className="field">
        <label htmlFor="decor-import-name">{t('decor.importing.name')}</label>
        <Combobox
          id="decor-import-name"
          className="input"
          autoFocus
          value={name}
          maxLength={MAX_NAME}
          suggestions={existing}
          onChange={setName}
        />
      </div>
      {notes.length > 0 && (
        <ul className="decor-import-notes" role="status">
          {notes.map((note) => (
            <li key={note}>{note}</li>
          ))}
        </ul>
      )}
      {plan.groups.length === 0 ? (
        <p className="hint">{t('decor.importing.nothing')}</p>
      ) : (
        <>
          {plan.groups.length > 8 && (
            <div className="decor-import-tools">
              <input
                className="input"
                type="search"
                value={filter}
                placeholder={t('decor.importing.filter')}
                aria-label={t('decor.importing.filter')}
                onChange={(event) => setFilter(event.target.value)}
              />
              <button type="button" className="btn small" onClick={() => setShown(true)}>
                {t('decor.importing.checkAll')}
              </button>
              <button type="button" className="btn small" onClick={() => setShown(false)}>
                {t('decor.importing.uncheckAll')}
              </button>
            </div>
          )}
          <ul className="decor-import-groups" aria-label={t('decor.importing.folders')}>
            {shown.length === 0 && <li className="hint">{t('decor.importing.noFolder')}</li>}
            {shown.map((group, i) => (
              <li key={group.id}>
                {archives > 1 && group.archive && shown[i - 1]?.archive !== group.archive && (
                  <p className="decor-import-archive">{group.archive}</p>
                )}
                <label className="decor-import-group">
                  <input
                    type="checkbox"
                    checked={checked.has(group.id)}
                    onChange={() => toggle(group.id)}
                  />
                  <span className="decor-import-folder" title={groupLabel(group, t)}>
                    {groupLabel(group, t)}
                  </span>
                  <span className="decor-import-detail">
                    {t('decor.importing.group', {
                      count: group.images.length,
                      size: formatFileSize(group.size),
                    })}
                    {group.sheets && ` · ${t('decor.importing.sheets')}`}
                  </span>
                </label>
              </li>
            ))}
          </ul>
          <p className="decor-import-summary" aria-live="polite">
            {t('decor.importing.retained', { count, total: plan.sources.length })}
            {'. '}
            {count > 0 &&
              (size === null
                ? estimate === null && t('decor.importing.estimating')
                : t('decor.importing.estimate', { size: formatFileSize(size) }))}
          </p>
          {count > room && (
            <p className="decor-import-warning" role="alert">
              {t('decor.importing.noRoom', { count, room, max: MAX_LIBRARY_IMAGES })}
            </p>
          )}
        </>
      )}
      <div className="decor-import-actions">
        <button type="button" className="btn" onClick={leave}>
          {t('decor.importing.cancel')}
        </button>
        <button type="button" className="btn primary" disabled={!valid} onClick={start}>
          {t('decor.importing.start', { count })}
        </button>
      </div>
    </div>
  );
}
