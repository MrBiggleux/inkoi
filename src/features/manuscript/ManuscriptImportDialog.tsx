import { useVirtualizer } from '@tanstack/react-virtual';
import { BookUp, Loader2 } from 'lucide-react';
import { memo, useMemo, useRef, useState } from 'react';
import { Modal } from '@/bestiaire/Modal';
import { Select } from '@/bestiaire/Select';
import { describeError, useLocale, useT } from '@/i18n';
import { backend } from '@/lib/backend';
import type { HeadingRole, ManuscriptHeading } from '@/lib/types';
import { useManuscript, type OpenManuscript } from '@/store/manuscript';
import { toast } from '@/store/toasts';
import { useWorkspace } from '@/store/workspace';
import {
  depths,
  initialRoles,
  levelRole,
  levels,
  planRoles,
  ROLES,
  setLevelRole,
  summary,
} from './model';
import './manuscript.css';

/** Hauteur d'une ligne de l'aperçu (liste virtualisée). */
const ROW = 44;

/**
 * Fenêtre « Manuscrit Word » (L1.11) : le découpage proposé par le cœur, à corriger avant
 * l'import. Chaque titre repéré a un rôle (partie, chapitre, intertitre, texte) ; un niveau
 * entier se change d'un coup. Rien n'est créé avant « Créer le livre ».
 */
export function ManuscriptImportDialog() {
  const current = useManuscript((s) => s.current);
  if (!current) return null;
  // Astuce React : la clé remet la fenêtre à zéro pour un autre manuscrit.
  return <ManuscriptDialog key={current.id} manuscript={current} />;
}

function ManuscriptDialog({ manuscript }: { manuscript: OpenManuscript }) {
  const t = useT();
  const locale = useLocale();
  const { outline } = manuscript;
  const headings = outline.headings;
  const [title, setTitle] = useState(outline.title);
  const [roles, setRoles] = useState(() => initialRoles(headings));
  const [busy, setBusy] = useState(false);
  const close = useManuscript((s) => s.close);
  const number = (n: number) => n.toLocaleString(locale);

  const counts = useMemo(() => summary(headings, roles), [headings, roles]);
  const indent = useMemo(() => depths(headings, roles), [headings, roles]);
  const levelList = useMemo(() => levels(headings), [headings]);
  const roleOptions = useMemo(
    () => ROLES.map((role) => ({ value: role, label: t(`manuscript.roles.${role}`) })),
    [t],
  );
  const setRole = useMemo(
    () => (index: number, role: HeadingRole) => setRoles((r) => new Map(r).set(index, role)),
    [],
  );

  const scroller = useRef<HTMLDivElement>(null);
  const virtualizer = useVirtualizer({
    count: headings.length,
    getScrollElement: () => scroller.current,
    estimateSize: () => ROW,
    overscan: 12,
  });

  const create = async () => {
    setBusy(true);
    try {
      const imported = await backend.manuscriptImport(manuscript.id, {
        title: title.trim(),
        roles: planRoles(roles),
        prefaceTitle: t('manuscript.preface'),
        parentId: manuscript.parentId ?? undefined,
      });
      close(true);
      await useWorkspace.getState().refresh([]);
      useWorkspace.getState().open(imported.bookId);
      toast(
        t('manuscript.created', {
          parts: imported.parts,
          chapters: t('manuscript.chapterCount', {
            count: imported.chapters,
            n: imported.chapters,
          }),
        }),
        'success',
      );
    } catch (e) {
      toast(t('manuscript.failed', { error: describeError(e) }), 'error');
      setBusy(false);
    }
  };

  return (
    <Modal open onClose={() => close()} title={t('manuscript.title')} className="manuscript-dialog">
      <div className="modal-body manuscript">
        <p className="hint">{t('manuscript.hint')}</p>
        <label className="manuscript-title">
          <span>{t('manuscript.bookTitle')}</span>
          <input className="input" value={title} onChange={(e) => setTitle(e.target.value)} />
        </label>
        <p className="manuscript-facts">
          {t('manuscript.facts', {
            words: number(outline.words),
            headings: number(headings.length),
            signatures: number(outline.signatures),
          })}
        </p>
        {headings.length === 0 ? (
          <p className="manuscript-empty">{t('manuscript.noHeadings')}</p>
        ) : (
          <>
            <fieldset className="manuscript-levels">
              <legend>{t('manuscript.byLevel')}</legend>
              {levelList.map(({ level, count }) => (
                <label key={level} className="manuscript-level">
                  <span>
                    {level === 0
                      ? t('manuscript.signedLevel', { count, n: number(count) })
                      : t('manuscript.level', { level, count, n: number(count) })}
                  </span>
                  <Select
                    value={levelRole(headings, roles, level) ?? ''}
                    options={[
                      ...(levelRole(headings, roles, level)
                        ? []
                        : [{ value: '', label: t('manuscript.mixed') }]),
                      ...roleOptions,
                    ]}
                    onChange={(role) =>
                      role && setRoles((r) => setLevelRole(headings, r, level, role as HeadingRole))
                    }
                    aria-label={t('manuscript.levelRole', { level })}
                    className="small"
                  />
                </label>
              ))}
            </fieldset>
            <p className="manuscript-summary" aria-live="polite">
              {t('manuscript.summary', {
                parts: number(counts.part),
                chapters: number(counts.chapter),
                sections: number(counts.section),
              })}
              {outline.prefaceWords > 0 &&
                ` · ${t('manuscript.prefaceNote', { n: number(outline.prefaceWords) })}`}
            </p>
            <div
              className="manuscript-list"
              ref={scroller}
              role="list"
              aria-label={t('manuscript.list')}
            >
              <div style={{ height: virtualizer.getTotalSize(), position: 'relative' }}>
                {virtualizer.getVirtualItems().map((item) => {
                  const heading = headings[item.index];
                  return (
                    <HeadingRow
                      key={heading.index}
                      heading={heading}
                      role={roles.get(heading.index) ?? 'text'}
                      depth={indent.get(heading.index) ?? 0}
                      top={item.start}
                      options={roleOptions}
                      onRole={setRole}
                      words={number(heading.words)}
                    />
                  );
                })}
              </div>
            </div>
          </>
        )}
      </div>
      <footer className="modal-footer">
        <button type="button" className="btn" onClick={() => close()} disabled={busy}>
          {t('manuscript.cancel')}
        </button>
        <button
          type="button"
          className="btn primary"
          disabled={busy || !title.trim()}
          onClick={() => void create()}
        >
          {busy ? (
            <Loader2 size={15} className="spin" aria-hidden />
          ) : (
            <BookUp size={15} aria-hidden />
          )}{' '}
          {t('manuscript.create')}
        </button>
      </footer>
    </Modal>
  );
}

/** Une ligne de l'aperçu : titre, origine, mots et rôle (`memo` : la liste peut être longue). */
const HeadingRow = memo(function HeadingRow({
  heading,
  role,
  depth,
  top,
  options,
  onRole,
  words,
}: {
  heading: ManuscriptHeading;
  role: HeadingRole;
  depth: number;
  top: number;
  options: { value: HeadingRole; label: string }[];
  onRole: (index: number, role: HeadingRole) => void;
  words: string;
}) {
  const t = useT();
  return (
    <div
      role="listitem"
      className={`manuscript-row role-${role}`}
      style={{ transform: `translateY(${top}px)`, height: ROW }}
    >
      <span className="manuscript-heading" style={{ paddingLeft: depth * 18 }}>
        {heading.text}
      </span>
      <span className="manuscript-source" title={t('manuscript.sourceTitle')}>
        {t(`manuscript.sources.${heading.source}`)}
      </span>
      <span className="manuscript-words">{words}</span>
      <Select
        value={role}
        options={options}
        onChange={(r) => onRole(heading.index, r as HeadingRole)}
        aria-label={t('manuscript.roleOf', { title: heading.text })}
        className="small"
      />
    </div>
  );
});
