import { defaultRangeExtractor, useVirtualizer, type Range } from '@tanstack/react-virtual';
import {
  AlertTriangle,
  ArrowLeft,
  File,
  FileText,
  Film,
  Image as ImageIcon,
  Lock,
  Music,
  type LucideIcon,
} from 'lucide-react';
import {
  memo,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
} from 'react';
import { holdFocus } from '@/app/focus';
import { Modal } from '@/bestiaire/Modal';
import { Select } from '@/bestiaire/Select';
import { recordDraftFiles } from '@/features/quicknote/draftFiles';
import { describeError, useLocale, useT } from '@/i18n';
import { extensionOf, formatFileSize } from '@/lib/attachments';
import { backend } from '@/lib/backend';
import type { AttachmentInventory, AttachmentUse, Citation, Unreadable } from '@/lib/types';
import { useAttachmentUrl } from '@/lib/useAttachmentUrl';
import { useJournalLock } from '@/store/journalLock';
import { useUiStore } from '@/store/ui';
import { useWorkspace } from '@/store/workspace';
import {
  counts,
  displayName,
  FILTERS,
  kindOf,
  SORTS,
  visibleFiles,
  type AttachmentFilter,
  type AttachmentKindLabel,
  type AttachmentSort,
} from './inventory';
import './attachments.css';

/** Hauteur d'une ligne de la liste (deux lignes de texte et l'aperçu), en px. */
const ROW_HEIGHT = 56;

const KIND_ICONS: Record<AttachmentKindLabel, LucideIcon> = {
  image: ImageIcon,
  pdf: FileText,
  video: Film,
  audio: Music,
  file: File,
};

/** Couleur de l'étiquette du statut (teintes des étiquettes, `base.css`). */
const STATUS_COLORS: Record<AttachmentUse['status'], string> = {
  cited: 'green',
  kept: 'blue',
  recent: 'yellow',
  unknown: 'gray',
  orphan: 'orange',
};

/** Filtres toujours proposés ; les autres seulement quand ils ont des fichiers. */
const ALWAYS_SHOWN: AttachmentFilter[] = ['all', 'orphan', 'kept'];

/** Lieux qui ne font que garder un fichier (comptés à part par le cœur). */
const KEPT_PLACES: Citation['place'][] = ['version', 'trash', 'quarantine', 'detached'];

type Loaded =
  (({ inventory: AttachmentInventory } | { error: unknown }) & { request: string }) | null;

/** Lit l'inventaire, après avoir dit au cœur les pièces jointes du brouillon de la note rapide. */
async function readInventory(): Promise<AttachmentInventory> {
  // Le brouillon vit dans le stockage local ; un brouillon d'avant cette vue n'a pas encore été
  // dit au cœur. Un échec n'empêche pas la lecture (ses fichiers resteraient « récents » ou
  // « orphelins » : dit par la note du détail).
  await recordDraftFiles().catch(() => undefined);
  return backend.attachmentInventory();
}

/**
 * Vue « Pièces jointes » (M2.2, Réglages › Données) : chaque fichier du dossier des pièces
 * jointes, avec ce qui le cite, calculé par le cœur à l'ouverture (toute la base lue, hors du fil
 * de l'interface). Liste virtualisée, tri, filtres, recherche ; le détail d'un fichier dit les
 * pages et les lignes qui le citent, et les ouvre. Rien n'est supprimé ici (lot M2.3).
 *
 * Journal verrouillé : le cœur n'en lit rien. Ce que rien d'autre ne cite est « inconnu » ; un
 * tel fichier n'a ni nom (il viendrait de l'entrée) ni aperçu (ce pourrait être sa photo), ni dans
 * la liste ni dans le détail. La vue relit tout quand le journal se verrouille ou s'ouvre.
 */
export default function AttachmentsDialog({ onClose }: { onClose: () => void }) {
  const t = useT();
  const locale = useLocale();
  const [loaded, setLoaded] = useState<Loaded>(null);
  const [attempt, setAttempt] = useState(0);
  const [filter, setFilter] = useState<AttachmentFilter>('all');
  const [sort, setSort] = useState<AttachmentSort>('date');
  const [query, setQuery] = useState('');
  const [selected, setSelected] = useState<string | null>(null);
  // Fichier dont le détail vient d'être fermé : la liste lui rend le focus.
  const [returnTo, setReturnTo] = useState<string | null>(null);
  const body = useRef<HTMLDivElement>(null);

  const unlocked = useJournalLock((s) => !!s.status?.unlocked);

  // Une lecture par demande : à l'ouverture, à chaque « Réessayer », et quand le journal se
  // verrouille ou s'ouvre. Ce qui a été lu pour une autre demande n'est plus montré (astuce React :
  // la clé de la demande est rangée avec sa réponse, rien n'est vidé dans l'effet).
  const request = `${attempt}:${unlocked}`;
  useEffect(() => {
    let live = true;
    readInventory().then(
      (inventory) => live && setLoaded({ request, inventory }),
      (error: unknown) => live && setLoaded({ request, error }),
    );
    return () => {
      live = false;
    };
  }, [request]);
  const current = loaded?.request === request ? loaded : null;

  // Pendant une relecture la liste disparaît, et le focus qu'elle avait avec elle : il va au
  // corps de la fenêtre, jamais à `<body>` (docs/UI.md §4), puis à la recherche quand la liste
  // revient. Effet de mise en page : avant que l'écran ne montre la fenêtre sans focus.
  useLayoutEffect(() => {
    if (!current && document.activeElement === document.body) body.current?.focus();
  }, [current]);

  const inventory = current && 'inventory' in current ? current.inventory : null;
  // Un filtre « Récentes » ou « Inconnues » n'est montré que s'il en reste : après une relecture
  // qui les a vidées, la liste revient à « Toutes » (sinon « Aucune ne correspond », sans filtre
  // visible pour en sortir). Dérivé à chaque rendu, sans effet.
  const total = useMemo(() => (inventory ? counts(inventory) : null), [inventory]);
  const shown: AttachmentFilter =
    total && !ALWAYS_SHOWN.includes(filter) && total[filter] === 0 ? 'all' : filter;
  const files = useMemo(
    () => (inventory ? visibleFiles(inventory, { filter: shown, sort, query, locale }) : []),
    [inventory, shown, sort, query, locale],
  );
  const file = inventory?.files.find((f) => f.id === selected) ?? null;
  // Une inconnue n'a pas d'aperçu tant qu'une source n'a pas été lue, que ce soit le journal
  // verrouillé ou une source abîmée (une entrée scellée indéchiffrable, peut-être) : c'est voulu,
  // ce pourrait être une photo du journal, même journal ouvert.
  const hideUnknown = !!inventory && (inventory.unread > 0 || inventory.unreadable.length > 0);

  return (
    <Modal
      open
      onClose={onClose}
      title={t('settings.data.attachments.title')}
      width={760}
      resizable="attachments"
      className="attachments-dialog"
      closeLabel={t('common.close')}
    >
      <div ref={body} className="modal-body attachments-body" tabIndex={-1}>
        {/* Astuce React : la zone vivante est toujours rendue ; seul son texte change. */}
        <p className="hint" role="status">
          {!current ? t('settings.data.attachments.loading') : null}
        </p>
        {current && 'error' in current && (
          <div className="attachments-failed">
            <p className="hint">
              {t('settings.data.attachments.failed', { message: describeError(current.error) })}
            </p>
            <button type="button" className="btn" onClick={() => setAttempt((n) => n + 1)}>
              {t('settings.data.attachments.retry')}
            </button>
          </div>
        )}
        {inventory && file && (
          <Detail
            file={file}
            days={inventory.orphanAfterDays}
            hidden={hideUnknown && file.status === 'unknown'}
            onBack={() => {
              setReturnTo(file.id);
              setSelected(null);
            }}
            onOpened={onClose}
          />
        )}
        {inventory && !file && (
          <>
            <Toolbar
              inventory={inventory}
              filter={shown}
              onFilter={setFilter}
              sort={sort}
              onSort={setSort}
              query={query}
              onQuery={setQuery}
              // La recherche prend le focus quand la liste paraît (la fenêtre s'ouvre avant la
              // fin de la lecture : son focus initial ne la trouve pas encore), sauf au retour
              // du détail, où il revient au fichier ouvert.
              focusSearch={returnTo === null}
            />
            <Notes inventory={inventory} />
            {files.length ? (
              <FileList
                files={files}
                hideUnknown={hideUnknown}
                focusId={returnTo}
                onFocused={() => setReturnTo(null)}
                onSelect={setSelected}
              />
            ) : (
              <p className="attachments-empty muted">
                {inventory.files.length
                  ? t('settings.data.attachments.noMatch')
                  : t('settings.data.attachments.empty')}
              </p>
            )}
          </>
        )}
      </div>
    </Modal>
  );
}

/** Ce que le calcul n'a pas pu lire, et les fichiers du dossier qui ne sont pas des pièces jointes. */
function Notes({ inventory }: { inventory: AttachmentInventory }) {
  const t = useT();
  return (
    <>
      {inventory.unread > 0 && (
        <p className="attachments-note hint">
          <Lock size={13} aria-hidden />
          {t('settings.data.attachments.locked', { count: inventory.unread })}
        </p>
      )}
      {inventory.unreadable.length > 0 && (
        <div className="attachments-note hint">
          <AlertTriangle size={13} aria-hidden />
          <div>
            <p>
              {t('settings.data.attachments.unreadable', { count: inventory.unreadable.length })}
            </p>
            <ul className="attachments-unreadable">
              {inventory.unreadable.map((source) => (
                <li key={`${source.place}:${source.pageId}`}>{unreadableLabel(t, source)}</li>
              ))}
            </ul>
          </div>
        </div>
      )}
      {inventory.foreign > 0 && (
        <p className="hint">
          {t('settings.data.attachments.foreign', { count: inventory.foreign })}
        </p>
      )}
    </>
  );
}

type Translate = ReturnType<typeof useT>;

function unreadableLabel(t: Translate, source: Unreadable) {
  const title = source.title || t('settings.data.attachments.untitled');
  return t('settings.data.attachments.unreadableSource', {
    place: t(`settings.data.attachments.places.${source.place}`),
    title,
    reason: source.reason,
  });
}

function Toolbar(props: {
  inventory: AttachmentInventory;
  filter: AttachmentFilter;
  onFilter: (filter: AttachmentFilter) => void;
  sort: AttachmentSort;
  onSort: (sort: AttachmentSort) => void;
  query: string;
  onQuery: (query: string) => void;
  focusSearch: boolean;
}) {
  const t = useT();
  const total = useMemo(() => counts(props.inventory), [props.inventory]);
  const size = useMemo(
    () => props.inventory.files.reduce((sum, file) => sum + file.size, 0),
    [props.inventory],
  );
  // « Toutes », « Orphelines » et « Gardées » toujours ; « Récentes » et « Inconnues » quand il y
  // en a (l'inconnu n'existe que si une source n'a pas pu être lue).
  const filters = FILTERS.filter((value) => ALWAYS_SHOWN.includes(value) || total[value] > 0);
  return (
    <div className="attachments-toolbar">
      <p className="muted attachments-summary">
        {t('settings.data.attachments.summary', {
          count: total.all,
          size: formatFileSize(size),
        })}
      </p>
      <div className="attachments-controls">
        <input
          autoFocus={props.focusSearch}
          className="input"
          type="search"
          value={props.query}
          placeholder={t('settings.data.attachments.search')}
          aria-label={t('settings.data.attachments.search')}
          onChange={(event) => props.onQuery(event.target.value)}
        />
        <Select
          aria-label={t('settings.data.attachments.sort')}
          value={props.sort}
          options={SORTS.map((value) => ({
            value,
            label: t(`settings.data.attachments.sorts.${value}`),
          }))}
          onChange={props.onSort}
        />
      </div>
      {/* Pastilles plutôt qu'un sélecteur segmenté : à 390 px, cinq choix passent à la ligne. */}
      <div
        className="attachments-filters"
        role="group"
        aria-label={t('settings.data.attachments.filter')}
      >
        {filters.map((value) => (
          <button
            key={value}
            type="button"
            className={`chip${props.filter === value ? ' on' : ''}`}
            aria-pressed={props.filter === value}
            onClick={() => props.onFilter(value)}
          >
            {t(`settings.data.attachments.filters.${value}`, { count: total[value] })}
          </button>
        ))}
      </div>
    </div>
  );
}

function FileList(props: {
  files: AttachmentUse[];
  hideUnknown: boolean;
  focusId: string | null;
  onFocused: () => void;
  onSelect: (id: string) => void;
}) {
  const t = useT();
  const { files, focusId, onFocused } = props;
  const scroller = useRef<HTMLDivElement>(null);
  const [active, setActive] = useState(0);
  const current = Math.max(0, Math.min(active, files.length - 1));
  // La ligne active est toujours dessinée, même hors de la vue : défiler à la molette ne démonte
  // pas le bouton qui a le focus (il tomberait sur `<body>`), et Tab trouve toujours une ligne
  // de la liste (la seule à `tabIndex` 0).
  const rangeExtractor = useCallback(
    (range: Range) => {
      const indexes = defaultRangeExtractor(range);
      if (!indexes.includes(current)) {
        indexes.push(current);
        indexes.sort((a, b) => a - b);
      }
      return indexes;
    },
    [current],
  );
  const virtualizer = useVirtualizer({
    count: files.length,
    getScrollElement: () => scroller.current,
    estimateSize: () => ROW_HEIGHT,
    getItemKey: (index) => files[index]?.id ?? index,
    overscan: 8,
    rangeExtractor,
  });
  const focusRow = (index: number) => {
    setActive(index);
    virtualizer.scrollToIndex(index, { align: 'auto' });
    requestAnimationFrame(() =>
      scroller.current?.querySelector<HTMLElement>(`[data-index="${index}"] button`)?.focus(),
    );
  };
  // Retour du détail : le fichier ouvert reprend le focus (jamais `<body>`, docs/UI.md §4).
  useEffect(() => {
    if (!focusId) return;
    const index = files.findIndex((f) => f.id === focusId);
    if (index >= 0) focusRow(index);
    onFocused();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- une fois, au retour du détail
  }, [focusId]);

  // Clavier : ↑ ↓ passent d'un fichier à l'autre, Début et Fin vont aux extrémités ; Tab entre
  // dans la liste sur le dernier fichier choisi et en sort aussitôt.
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const step: Record<string, number> = {
      ArrowDown: current + 1,
      ArrowUp: current - 1,
      Home: 0,
      End: files.length - 1,
      PageDown: current + 8,
      PageUp: current - 8,
    };
    if (!(event.key in step)) return;
    event.preventDefault();
    focusRow(Math.min(files.length - 1, Math.max(0, step[event.key])));
  };

  return (
    <div
      ref={scroller}
      className="attachments-scroll"
      role="list"
      aria-label={t('settings.data.attachments.list')}
      onKeyDown={onKeyDown}
    >
      <div style={{ height: virtualizer.getTotalSize(), position: 'relative' }}>
        {virtualizer.getVirtualItems().map((item) => {
          const file = files[item.index];
          return (
            <div
              key={item.key}
              data-index={item.index}
              className="attachments-row"
              style={{ transform: `translateY(${item.start}px)` }}
              role="listitem"
              // La liste ne dessine que quelques lignes : un lecteur d'écran annonce le total et
              // la place de chacune par ces attributs.
              aria-setsize={files.length}
              aria-posinset={item.index + 1}
            >
              <FileRow
                file={file}
                index={item.index}
                hidePreview={props.hideUnknown && file.status === 'unknown'}
                tabbable={item.index === current}
                onSelect={props.onSelect}
                onFocus={setActive}
              />
            </div>
          );
        })}
      </div>
    </div>
  );
}

/** Une ligne de la liste. Astuce React : `memo` + props simples, seules les lignes qui changent
 * se redessinent pendant le défilement. */
const FileRow = memo(function FileRow({
  file,
  index,
  hidePreview,
  tabbable,
  onSelect,
  onFocus,
}: {
  file: AttachmentUse;
  index: number;
  hidePreview: boolean;
  tabbable: boolean;
  onSelect: (id: string) => void;
  onFocus: (index: number) => void;
}) {
  const t = useT();
  const locale = useLocale();
  const kind = kindOf(file.id);
  return (
    <button
      type="button"
      className="attachments-item"
      tabIndex={tabbable ? 0 : -1}
      onClick={() => onSelect(file.id)}
      // Un clic ou un Tab qui pose le focus ici en fait la ligne active, gardée dessinée.
      onFocus={() => onFocus(index)}
    >
      <Thumb id={file.id} kind={kind} hidden={hidePreview} />
      <span className="attachments-text">
        <span className="attachments-name">{displayName(file)}</span>
        <span className="attachments-meta faint">
          {[typeLabel(t, file.id, kind), formatFileSize(file.size), dateLabel(file, locale)]
            .filter(Boolean)
            .join(' · ')}
        </span>
      </span>
      <StatusBadge file={file} />
    </button>
  );
});

function StatusBadge({ file }: { file: AttachmentUse }) {
  const t = useT();
  const label =
    file.status === 'cited'
      ? t('settings.data.attachments.cited', { count: file.cited })
      : t(`settings.data.attachments.${file.status}`);
  return (
    <span className="tag attachments-status" data-color={STATUS_COLORS[file.status]}>
      {label}
    </span>
  );
}

/** Aperçu d'une image (chargé quand la ligne paraît), sinon l'icône de son genre. */
function Thumb({
  id,
  kind,
  hidden,
  large,
}: {
  id: string;
  kind: AttachmentKindLabel;
  hidden: boolean;
  large?: boolean;
}) {
  const shows = kind === 'image' && !hidden;
  const url = useAttachmentUrl(shows ? id : undefined);
  const Icon = hidden ? Lock : KIND_ICONS[kind];
  return (
    <span className={`attachments-thumb${large ? ' is-large' : ''}`} aria-hidden>
      {shows && url ? (
        <img src={url} alt="" loading="lazy" decoding="async" draggable={false} />
      ) : (
        <Icon size={large ? 28 : 18} />
      )}
    </span>
  );
}

function typeLabel(t: Translate, id: string, kind: AttachmentKindLabel) {
  const extension = extensionOf(id).toUpperCase();
  const label = t(`settings.data.attachments.kinds.${kind}`);
  return extension && extension !== label ? `${label} ${extension}` : label;
}

function dateLabel(file: AttachmentUse, locale: string) {
  return file.modified
    ? new Date(file.modified).toLocaleDateString(locale, {
        day: 'numeric',
        month: 'short',
        year: 'numeric',
      })
    : '';
}

function Detail({
  file,
  days,
  hidden,
  onBack,
  onOpened,
}: {
  file: AttachmentUse;
  /** Délai avant qu'un fichier que rien ne cite soit dit orphelin (le cœur le donne). */
  days: number;
  /** Inconnue alors qu'une source n'a pas été lue : ni aperçu (photo du journal, peut-être). */
  hidden: boolean;
  onBack: () => void;
  onOpened: () => void;
}) {
  const t = useT();
  const locale = useLocale();
  const back = useRef<HTMLButtonElement>(null);
  const kind = kindOf(file.id);
  const live = file.citations.filter((c) => !KEPT_PLACES.includes(c.place));
  const kept = file.citations.filter((c) => KEPT_PLACES.includes(c.place));
  // Le détail remplace la liste : le focus va au bouton qui y ramène.
  useEffect(() => {
    back.current?.focus();
  }, []);
  const note =
    file.status === 'orphan'
      ? t('settings.data.attachments.noneCited', { days })
      : file.status === 'recent'
        ? t('settings.data.attachments.recentCited', { days })
        : file.status === 'unknown'
          ? t('settings.data.attachments.unknownCited')
          : file.status === 'kept'
            ? t('settings.data.attachments.keptOnly')
            : null;
  return (
    <div className="attachments-detail">
      <button ref={back} type="button" className="btn ghost small" onClick={onBack}>
        <ArrowLeft size={14} aria-hidden /> {t('settings.data.attachments.back')}
      </button>
      <div className="attachments-detail-head">
        <Thumb id={file.id} kind={kind} hidden={hidden} large />
        <div className="attachments-text">
          <h3 className="attachments-name">{displayName(file)}</h3>
          <StatusBadge file={file} />
        </div>
      </div>
      <dl className="attachments-facts">
        <dt>{t('settings.data.attachments.type')}</dt>
        <dd>{typeLabel(t, file.id, kind)}</dd>
        <dt>{t('settings.data.attachments.size')}</dt>
        <dd>{formatFileSize(file.size)}</dd>
        {file.modified && (
          <>
            <dt>{t('settings.data.attachments.date')}</dt>
            <dd>{dateLabel(file, locale)}</dd>
          </>
        )}
        <dt>{t('settings.data.attachments.id')}</dt>
        <dd className="attachments-id">{file.id}</dd>
      </dl>
      {note && <p className="hint">{note}</p>}
      {live.length > 0 && (
        <CitationList
          title={t('settings.data.attachments.citedBy')}
          items={live}
          onOpened={onOpened}
        />
      )}
      {kept.length > 0 && (
        <CitationList
          title={t('settings.data.attachments.keptBy')}
          items={kept}
          onOpened={onOpened}
        />
      )}
    </div>
  );
}

function CitationList({
  title,
  items,
  onOpened,
}: {
  title: string;
  items: Citation[];
  onOpened: () => void;
}) {
  return (
    <section className="attachments-citations">
      <h4>{title}</h4>
      <ul>
        {items.map((citation, index) => (
          <CitationItem
            key={`${citation.place}:${citation.pageId}:${citation.rowId}:${index}`}
            citation={citation}
            onOpened={onOpened}
          />
        ))}
      </ul>
    </section>
  );
}

/** Nom d'un réglage cité : ceux que l'on connaît, sinon « un réglage de l'application ». */
function settingLabel(t: Translate, key: string) {
  return key === 'decor.library'
    ? t('settings.data.attachments.decorLibrary')
    : t('settings.data.attachments.setting');
}

function CitationItem({ citation, onOpened }: { citation: Citation; onOpened: () => void }) {
  const t = useT();
  // Sélecteur étroit : seulement la page citée, pour son titre et savoir qu'elle est là.
  const page = useWorkspace((s) =>
    citation.pageId ? (s.pages.find((p) => p.id === citation.pageId) ?? null) : null,
  );
  const place = citation.place;
  const label =
    place === 'settings'
      ? settingLabel(t, citation.title)
      : place === 'draft'
        ? t('settings.data.attachments.draft')
        : citation.title || page?.title || t('settings.data.attachments.untitled');
  const where =
    place === 'row'
      ? t('settings.data.attachments.places.row', {
          base: page?.title || t('settings.data.attachments.untitled'),
        })
      : t(`settings.data.attachments.places.${place}`);
  // Une page, une ligne ou la version d'une page encore là s'ouvrent ; la corbeille, un état
  // détaché, un réglage, non.
  const opens = !!page && (place === 'page' || place === 'row' || place === 'version');
  const open = () => {
    if (!citation.pageId) return;
    onOpened();
    useUiStore.getState().closeSettings();
    useWorkspace.getState().open(citation.pageId, place === 'row' ? citation.rowId : null);
    // Les deux fenêtres fermées, le focus va à la page ouverte, jamais à `<body>` (docs/UI.md §4).
    holdFocus(null);
  };
  return (
    <li className="attachments-citation">
      <span className="attachments-text">
        <span className="attachments-name">
          {citation.journal && (
            <Lock size={12} aria-label={t('settings.data.attachments.journal')} />
          )}{' '}
          {label}
        </span>
        <span className="attachments-meta faint">{where}</span>
      </span>
      {opens && (
        <button type="button" className="btn small" onClick={open}>
          {t('settings.data.attachments.openPage')}
        </button>
      )}
    </li>
  );
}
