import {
  ArrowDown,
  ArrowUp,
  CalendarClock,
  Flag,
  Link2,
  Plus,
  Search,
  Trash2,
  Unlink,
} from 'lucide-react';
import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Modal } from '@/bestiaire/Modal';
import { Select } from '@/bestiaire/Select';
import { KIND_INFO } from '@/components/kinds';
import { PageIcon } from '@/components/PageIcon';
import { Popover } from '@/components/Popover';
import { MenuItem } from '@/components/ui';
import { toggleAgendaItem, useAgenda } from '@/store/agenda';
import type { AgendaItem } from '@/features/database/agenda';
import { describeError, useLocale, useT } from '@/i18n';
import { backend } from '@/lib/backend';
import type { Page, PageKind, PageSummary } from '@/lib/types';
import { toast } from '@/store/toasts';
import { usePageSaver, useWorkspace } from '@/store/workspace';
import {
  addMilestone,
  attachPage,
  defaultRole,
  detachPage,
  isLate,
  LINK_ROLES,
  moveMilestone,
  nextMilestone,
  progress,
  PROJECT_STATUSES,
  projectPageIds,
  projectPages,
  readProject,
  removeMilestone,
  setRole,
  updateMilestone,
  type LinkRole,
  type Milestone,
  type ProjectContent,
  type ProjectPage,
} from './model';
import './project.css';

/** Date du jour sur l'appareil, `YYYY-MM-DD`. */
function todayKey(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

/** Jours entre deux dates `YYYY-MM-DD` (b − a). */
const daysBetween = (a: string, b: string) =>
  Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86_400_000);

/** Types proposés par « Nouvelle page » : rangés sous le projet. */
const NEW_KINDS: PageKind[] = ['document', 'diagram', 'database', 'notebook'];

/** Page Projet (C2.1) : état, dates, description, jalons, pages par rôle et tâches datées. */
export function ProjectView({ page }: { page: Page }) {
  const initial = useMemo(() => readProject(page.content), [page.content]);
  const save = usePageSaver<ProjectContent>(page, 400);
  return <Editor projectId={page.id} initial={initial} onSave={save} />;
}

function Editor({
  projectId,
  initial,
  onSave,
}: {
  projectId: string;
  initial: ProjectContent;
  onSave: (content: ProjectContent) => void;
}) {
  const t = useT();
  const [project, setProject] = useState(initial);
  const current = useRef(initial);
  // Astuce React : `commit` lit la dernière version dans une ref et ne change jamais d'identité ;
  // les lignes en `memo` qui la reçoivent ne se redessinent pas à chaque frappe ailleurs.
  const commit = useCallback(
    (update: (p: ProjectContent) => ProjectContent) => {
      const next = update(current.current);
      if (next === current.current) return;
      current.current = next;
      setProject(next);
      onSave(next);
    },
    [onSave],
  );

  const pages = useWorkspace((s) => s.pages);
  const groups = useMemo(
    () => projectPages(projectId, project, pages),
    [projectId, project, pages],
  );
  const ids = useMemo(() => projectPageIds(groups), [groups]);
  const [attaching, setAttaching] = useState(false);

  return (
    <div className="project" aria-label={t('project.overview')}>
      <Summary project={project} commit={commit} />
      <label className="project-description">
        <span className="project-label">{t('project.description')}</span>
        <AutoTextarea
          value={project.description}
          placeholder={t('project.descriptionPlaceholder')}
          onChange={(description) => commit((p) => ({ ...p, description }))}
        />
      </label>
      <div className="project-grid">
        <div className="project-column">
          <Milestones project={project} commit={commit} />
          <Tasks pageIds={ids} />
        </div>
        <div className="project-column">
          <Pages
            projectId={projectId}
            groups={groups}
            commit={commit}
            onAttach={() => setAttaching(true)}
          />
          <Mentions projectId={projectId} known={ids} />
        </div>
      </div>
      {attaching && (
        <AttachDialog
          projectId={projectId}
          linked={new Set(project.links.map((l) => l.pageId))}
          onPick={(picked) => {
            commit((p) => attachPage(p, picked.id, defaultRole(picked.kind)));
            toast(
              t('project.pages.attached', { title: picked.title || t('common.untitled') }),
              'success',
            );
            setAttaching(false);
          }}
          onClose={() => setAttaching(false)}
        />
      )}
    </div>
  );
}

type Commit = (update: (p: ProjectContent) => ProjectContent) => void;

/* ── En-tête : état, dates, avancement ──────────────────────────────────── */

function Summary({ project, commit }: { project: ProjectContent; commit: Commit }) {
  const t = useT();
  const locale = useLocale();
  const today = todayKey();
  const { done, total } = progress(project);
  const percent = total ? Math.round((done / total) * 100) : 0;
  const next = nextMilestone(project);
  const left =
    project.target && project.status !== 'done' ? daysBetween(today, project.target) : null;
  const format = (date: string) =>
    new Date(`${date}T00:00:00`).toLocaleDateString(locale, { day: 'numeric', month: 'short' });

  return (
    <section className="project-summary">
      {/* Choix exclusif du système (`.segmented`) ; seule la couleur de l'état choisi est propre au projet. */}
      <div className="segmented project-status" role="group" aria-label={t('project.status.label')}>
        {PROJECT_STATUSES.map((status) => (
          <button
            key={status}
            type="button"
            className={`is-${status}${project.status === status ? ' active' : ''}`}
            aria-pressed={project.status === status}
            onClick={() => commit((p) => ({ ...p, status }))}
          >
            {t(`project.status.${status}`)}
          </button>
        ))}
      </div>
      <div className="project-dates">
        <DateField
          label={t('project.dates.start')}
          value={project.start}
          onChange={(start) => commit((p) => ({ ...p, start }))}
        />
        <DateField
          label={t('project.dates.target')}
          value={project.target}
          onChange={(target) => commit((p) => ({ ...p, target }))}
        />
        {left !== null && (
          <span className={`project-countdown${left < 0 ? ' is-late' : ''}`}>
            <CalendarClock size={14} aria-hidden />
            {left === 0
              ? t('project.dates.today')
              : left > 0
                ? t('project.dates.remaining', { count: left })
                : t('project.dates.late', { count: -left })}
          </span>
        )}
      </div>
      <div className="project-progress">
        <div
          className="project-bar"
          role="progressbar"
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={percent}
          aria-label={t('project.milestones.title')}
        >
          <span style={{ width: `${percent}%` }} />
        </div>
        <span className="project-progress-text">
          {total ? t('project.milestones.progress', { done, total }) : null}
          {next && (
            <span className="faint">
              {' · '}
              {t('project.milestones.next', {
                title: next.date ? `${next.title} (${format(next.date)})` : next.title,
              })}
            </span>
          )}
        </span>
      </div>
    </section>
  );
}

function DateField({
  label,
  value,
  onChange,
}: {
  label: string;
  value: string | null;
  onChange: (value: string | null) => void;
}) {
  return (
    <label className="project-date">
      <span className="project-label">{label}</span>
      <input
        type="date"
        className="input"
        value={value ?? ''}
        onChange={(e) => onChange(e.target.value || null)}
      />
    </label>
  );
}

/** Zone de texte qui grandit avec son contenu. */
function AutoTextarea({
  value,
  placeholder,
  onChange,
}: {
  value: string;
  placeholder: string;
  onChange: (value: string) => void;
}) {
  const ref = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${el.scrollHeight}px`;
  }, [value]);
  return (
    <textarea
      ref={ref}
      rows={2}
      value={value}
      placeholder={placeholder}
      onChange={(e) => onChange(e.target.value)}
    />
  );
}

/* ── Jalons ─────────────────────────────────────────────────────────────── */

function Milestones({ project, commit }: { project: ProjectContent; commit: Commit }) {
  const t = useT();
  const [draft, setDraft] = useState('');
  const today = todayKey();
  const add = () => {
    const title = draft.trim();
    if (!title) return;
    commit((p) => addMilestone(p, title)[0]);
    setDraft('');
  };
  return (
    <section className="project-card">
      <h2 className="project-card-title">
        <Flag size={16} aria-hidden /> {t('project.milestones.title')}
      </h2>
      {project.milestones.length === 0 && (
        <p className="project-empty">{t('project.milestones.empty')}</p>
      )}
      <ol className="project-milestones">
        {project.milestones.map((m, i) => (
          <MilestoneRow
            key={m.id}
            milestone={m}
            late={isLate(m, today)}
            first={i === 0}
            last={i === project.milestones.length - 1}
            commit={commit}
          />
        ))}
      </ol>
      <div className="project-add">
        <Plus size={15} aria-hidden />
        <input
          className="input"
          value={draft}
          placeholder={t('project.milestones.placeholder')}
          aria-label={t('project.milestones.add')}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') add();
          }}
        />
      </div>
    </section>
  );
}

const MilestoneRow = memo(function MilestoneRow({
  milestone,
  late,
  first,
  last,
  commit,
}: {
  milestone: Milestone;
  late: boolean;
  first: boolean;
  last: boolean;
  commit: Commit;
}) {
  const t = useT();
  const id = milestone.id;
  return (
    <li
      className={`project-milestone${milestone.done ? ' is-done' : ''}${late ? ' is-late' : ''}`}
      onKeyDown={(e) => {
        // Alt + ↑ / ↓ : réordonner, comme les listes du reste de l'application.
        if (!e.altKey || (e.key !== 'ArrowUp' && e.key !== 'ArrowDown')) return;
        e.preventDefault();
        commit((p) => moveMilestone(p, id, e.key === 'ArrowUp' ? -1 : 1));
      }}
    >
      <input
        type="checkbox"
        checked={milestone.done}
        aria-label={t('project.milestones.reached')}
        onChange={(e) => commit((p) => updateMilestone(p, id, { done: e.target.checked }))}
      />
      <input
        className="project-milestone-title"
        value={milestone.title}
        aria-label={t('project.milestones.name')}
        onChange={(e) => commit((p) => updateMilestone(p, id, { title: e.target.value }))}
      />
      {late && <span className="project-late">{t('project.milestones.late')}</span>}
      <input
        type="date"
        className="input project-milestone-date"
        value={milestone.date ?? ''}
        aria-label={t('project.milestones.date')}
        onChange={(e) => commit((p) => updateMilestone(p, id, { date: e.target.value || null }))}
      />
      <span className="project-row-actions">
        <button
          type="button"
          className="icon-btn small"
          disabled={first}
          title={t('project.milestones.moveUp')}
          aria-label={t('project.milestones.moveUp')}
          onClick={() => commit((p) => moveMilestone(p, id, -1))}
        >
          <ArrowUp size={14} />
        </button>
        <button
          type="button"
          className="icon-btn small"
          disabled={last}
          title={t('project.milestones.moveDown')}
          aria-label={t('project.milestones.moveDown')}
          onClick={() => commit((p) => moveMilestone(p, id, 1))}
        >
          <ArrowDown size={14} />
        </button>
        <button
          type="button"
          className="icon-btn small"
          title={t('project.milestones.remove')}
          aria-label={t('project.milestones.remove')}
          onClick={() => commit((p) => removeMilestone(p, id))}
        >
          <Trash2 size={14} />
        </button>
      </span>
    </li>
  );
});

/* ── Pages du projet ────────────────────────────────────────────────────── */

function Pages({
  projectId,
  groups,
  commit,
  onAttach,
}: {
  projectId: string;
  groups: Map<LinkRole, ProjectPage[]>;
  commit: Commit;
  onAttach: () => void;
}) {
  const t = useT();
  const [menu, setMenu] = useState<HTMLElement | null>(null);
  const empty = [...groups.values()].every((list) => !list.length);
  const create = (kind: PageKind) => {
    setMenu(null);
    void useWorkspace
      .getState()
      .create(kind, projectId)
      .catch((error: unknown) => toast(describeError(error), 'error'));
  };
  return (
    <section className="project-card">
      <div className="project-card-head">
        <h2 className="project-card-title">
          <Link2 size={16} aria-hidden /> {t('project.pages.title')}
        </h2>
        <span className="project-card-actions">
          <button type="button" className="btn small" onClick={onAttach}>
            <Search size={14} aria-hidden /> {t('project.pages.attach')}
          </button>
          <button
            type="button"
            className="btn small"
            aria-haspopup="menu"
            aria-expanded={!!menu}
            onClick={(e) => setMenu(menu ? null : e.currentTarget)}
          >
            <Plus size={14} aria-hidden /> {t('project.pages.create')}
          </button>
        </span>
      </div>
      {menu && (
        <Popover anchor={menu} onClose={() => setMenu(null)} placement="bottom-end">
          {NEW_KINDS.map((kind) => (
            <MenuItem
              key={kind}
              icon={<PageIcon kind={kind} icon={null} size={15} />}
              label={KIND_INFO[kind].label}
              onClick={() => create(kind)}
            />
          ))}
        </Popover>
      )}
      {empty && <p className="project-empty">{t('project.pages.empty')}</p>}
      {LINK_ROLES.map((role) => {
        const list = groups.get(role) ?? [];
        if (!list.length) return null;
        return (
          <div key={role} className="project-group">
            <h3>
              {t(`project.pages.roles.${role}`)} <span className="faint">{list.length}</span>
            </h3>
            <ul className="project-pages">
              {list.map((entry) => (
                <PageCard key={entry.page.id} entry={entry} commit={commit} />
              ))}
            </ul>
          </div>
        );
      })}
    </section>
  );
}

const PageCard = memo(function PageCard({ entry, commit }: { entry: ProjectPage; commit: Commit }) {
  const t = useT();
  const { page, role, source } = entry;
  return (
    <li className="project-page">
      <button
        type="button"
        className="project-page-open"
        onClick={() => useWorkspace.getState().open(page.id)}
      >
        <PageIcon kind={page.kind} icon={page.icon} size={18} />
        <span className="project-page-text">
          <span className="project-page-title">{page.title || t('common.untitled')}</span>
          <span className="faint">
            {source === 'child' ? t('project.pages.child') : KIND_INFO[page.kind]?.label}
          </span>
        </span>
      </button>
      {source === 'link' && (
        <span className="project-row-actions">
          <Select<LinkRole>
            aria-label={t('project.pages.role')}
            className="project-role"
            value={role}
            options={LINK_ROLES.map((value) => ({
              value,
              label: t(`project.pages.role1.${value}`),
            }))}
            onChange={(next) => commit((p) => setRole(p, page.id, next))}
          />
          <button
            type="button"
            className="icon-btn"
            title={t('project.pages.detach')}
            aria-label={t('project.pages.detach')}
            onClick={() => commit((p) => detachPage(p, page.id))}
          >
            <Unlink size={14} />
          </button>
        </span>
      )}
    </li>
  );
});

/** Pages qui citent le projet (mention, bloc « page ») sans en faire partie. */
function Mentions({ projectId, known }: { projectId: string; known: Set<string> }) {
  const t = useT();
  const pages = useWorkspace((s) => s.pages);
  const [ids, setIds] = useState<string[]>([]);
  useEffect(() => {
    let alive = true;
    void backend
      .backlinks(projectId)
      .then((found) => alive && setIds(found))
      .catch(() => {});
    return () => {
      alive = false;
    };
    // Relu à l'ouverture du projet : les rétroliens ne bougent qu'en écrivant ailleurs.
  }, [projectId]);
  const list = ids
    .filter((id) => !known.has(id))
    .map((id) => pages.find((p) => p.id === id))
    .filter((p): p is PageSummary => !!p);
  if (!list.length) return null;
  return (
    <section className="project-card">
      <h2 className="project-card-title">{t('project.mentions')}</h2>
      <ul className="project-chips">
        {list.map((p) => (
          <li key={p.id}>
            <button
              type="button"
              className="chip"
              onClick={() => useWorkspace.getState().open(p.id)}
            >
              <PageIcon kind={p.kind} icon={p.icon} size={14} />
              {p.title || t('common.untitled')}
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}

/* ── Tâches datées des pages du projet ──────────────────────────────────── */

const TASK_LIMIT = 8;

function Tasks({ pageIds }: { pageIds: Set<string> }) {
  const t = useT();
  const locale = useLocale();
  const items = useAgenda((s) => s.items);
  const today = todayKey();
  const { open, done } = useMemo(() => {
    const mine = items.filter((i) => pageIds.has(i.pageId));
    return {
      open: mine.filter((i) => !i.done).sort((a, b) => a.date.localeCompare(b.date)),
      done: mine.filter((i) => i.done).length,
    };
  }, [items, pageIds]);
  const format = (item: AgendaItem) =>
    new Date(`${item.date.slice(0, 10)}T00:00:00`).toLocaleDateString(locale, {
      day: 'numeric',
      month: 'short',
    });
  return (
    <section className="project-card">
      <div className="project-card-head">
        <h2 className="project-card-title">
          <CalendarClock size={16} aria-hidden /> {t('project.tasks.title')}
        </h2>
        {open.length + done > 0 && (
          <span className="faint">
            {t('project.tasks.open', { count: open.length })} ·{' '}
            {t('project.tasks.done', { count: done })}
          </span>
        )}
      </div>
      {open.length === 0 && <p className="project-empty">{t('project.tasks.empty')}</p>}
      <ul className="project-tasks">
        {open.slice(0, TASK_LIMIT).map((item) => (
          <li
            key={`${item.pageId}:${item.rowId}:${item.propertyId}`}
            className={item.date.slice(0, 10) < today ? 'is-late' : ''}
          >
            <input
              type="checkbox"
              checked={item.done}
              aria-label={t('project.tasks.toggle', { title: item.title })}
              onChange={() =>
                void toggleAgendaItem(item).catch((error: unknown) =>
                  toast(describeError(error), 'error'),
                )
              }
            />
            <button
              type="button"
              className="project-task-title"
              onClick={() => useWorkspace.getState().open(item.pageId)}
            >
              {item.title}
            </button>
            <span className="project-task-date">{format(item)}</span>
          </li>
        ))}
      </ul>
      {open.length > TASK_LIMIT && (
        <p className="faint project-more">+{open.length - TASK_LIMIT}</p>
      )}
    </section>
  );
}

/* ── Rattacher une page ─────────────────────────────────────────────────── */

const normalize = (s: string) =>
  s
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .toLowerCase();

function AttachDialog({
  projectId,
  linked,
  onPick,
  onClose,
}: {
  projectId: string;
  linked: Set<string>;
  onPick: (page: PageSummary) => void;
  onClose: () => void;
}) {
  const t = useT();
  const pages = useWorkspace((s) => s.pages);
  const [query, setQuery] = useState('');
  const candidates = useMemo(() => {
    const q = normalize(query.trim());
    return pages
      .filter((p) => p.id !== projectId && p.kind !== 'folder' && !linked.has(p.id))
      .filter((p) => !q || normalize(p.title).includes(q))
      .slice(0, 60);
  }, [pages, projectId, linked, query]);
  return (
    <Modal
      open
      onClose={onClose}
      title={t('project.pages.attachTitle')}
      closeLabel={t('common.close')}
      className="move-dialog"
    >
      <div className="modal-body">
        <input
          className="input"
          autoFocus
          placeholder={t('project.pages.search')}
          aria-label={t('project.pages.search')}
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && candidates[0]) onPick(candidates[0]);
          }}
        />
        <div className="destination-list">
          {candidates.length === 0 && <p className="faint">{t('project.pages.noResult')}</p>}
          {candidates.map((p) => (
            <button key={p.id} type="button" className="menu-item" onClick={() => onPick(p)}>
              <PageIcon kind={p.kind} icon={p.icon} size={15} />
              <span className="label">{p.title || t('common.untitled')}</span>
              <span className="hint">{t(`project.pages.role1.${defaultRole(p.kind)}`)}</span>
            </button>
          ))}
        </div>
      </div>
    </Modal>
  );
}
