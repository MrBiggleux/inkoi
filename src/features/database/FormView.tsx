import { CheckCircle2, RotateCcw, Send } from 'lucide-react';
import { useMemo, useState } from 'react';
import { useT } from '@/i18n';
import { Cell } from './Cell';
import { DatabaseContext, useDatabase, type DatabaseContextValue } from './context';
import { PropertyIcon } from './icons';
import type { DatabaseContent, Row } from './model';
import { addRow } from './ops';
import { titleProperty } from './values';
import { rowOpener } from './rowOpener';

const DRAFT = 'form-draft';
const emptyDraft = (): Row => {
  const now = new Date().toISOString();
  return { id: DRAFT, cells: {}, createdAt: now, updatedAt: now };
};

/**
 * Vue Formulaire (reprise des formulaires de Notion) : les propriétés visibles de la vue, à
 * remplir, puis « Envoyer » ajoute une ligne à la base. Le brouillon reste hors de la base tant
 * qu'il n'est pas envoyé ; les propriétés calculées (formules, cumuls) ne sont pas demandées.
 */
export function FormView() {
  const base = useDatabase();
  const { db, view, change, openRow } = base;
  const t = useT();
  const [draft, setDraft] = useState<Row>(emptyDraft);
  const [sent, setSent] = useState<string | null>(null);
  const title = titleProperty(db);
  const fields = db.properties.filter(
    (p) =>
      p.type !== 'formula' &&
      p.type !== 'rollup' &&
      p.id !== title?.id &&
      !view.hidden?.includes(p.id),
  );

  // Astuce React : un contexte imbriqué « prête » le brouillon aux cellules comme s'il était
  // une ligne de la base ; leurs modifications reviennent ici au lieu d'être enregistrées.
  const context = useMemo<DatabaseContextValue>(() => {
    const withDraft: DatabaseContent = { ...db, rows: [...db.rows, draft] };
    return {
      ...base,
      db: withDraft,
      change: (fn) => {
        const next = fn(withDraft);
        const row = next.rows.find((r) => r.id === DRAFT);
        if (row) setDraft(row);
        // Une option créée depuis le formulaire appartient à la base.
        if (next.properties !== withDraft.properties)
          change((d) => ({ ...d, properties: next.properties }));
      },
    };
  }, [base, db, draft, change]);

  const empty = Object.values(draft.cells).every(
    (v) => v === null || v === '' || (Array.isArray(v) && !v.length),
  );
  const submit = () => {
    if (empty) return;
    let created: Row | null = null;
    change((d) => {
      const [next, row] = addRow(d, draft.cells);
      created = row;
      return next;
    });
    setSent((created as Row | null)?.id ?? null);
    setDraft(emptyDraft());
  };

  return (
    <DatabaseContext.Provider value={context}>
      <form
        className="db-form"
        aria-label={view.name}
        onSubmit={(e) => {
          e.preventDefault();
          submit();
        }}
      >
        <h3 className="db-form-title">{view.name}</h3>
        {
          <label className="db-form-field">
            <span className="db-form-label">
              <PropertyIcon type={title.type} /> {title.name}
            </span>
            <input
              className="input"
              value={String(draft.cells[title.id] ?? '')}
              onChange={(e) =>
                setDraft((d) => ({ ...d, cells: { ...d.cells, [title.id]: e.target.value } }))
              }
            />
          </label>
        }
        {fields.map((p) => (
          <div key={p.id} className="db-form-field" role="group" aria-label={p.name}>
            <span className="db-form-label">
              <PropertyIcon type={p.type} /> {p.name}
            </span>
            <div className="db-form-value">
              <Cell row={draft} property={p} variant="form" />
            </div>
          </div>
        ))}
        <div className="db-form-actions">
          <button
            type="button"
            className="btn"
            disabled={empty}
            onClick={() => setDraft(emptyDraft())}
          >
            <RotateCcw size={14} aria-hidden /> {t('database.form.clear')}
          </button>
          <button type="submit" className="btn primary" disabled={empty}>
            <Send size={14} aria-hidden /> {t('database.form.submit')}
          </button>
        </div>
        {sent && (
          <p className="db-form-sent" role="status">
            <CheckCircle2 size={15} aria-hidden /> {t('database.form.sent')}{' '}
            <button type="button" className="btn small ghost" {...rowOpener(openRow, sent)}>
              {t('database.form.open')}
            </button>
          </p>
        )}
      </form>
    </DatabaseContext.Provider>
  );
}
