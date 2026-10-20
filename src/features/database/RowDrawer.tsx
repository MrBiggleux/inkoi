import { Copy, Trash2, X } from "lucide-react";
import { AnimatePresence, motion } from "motion/react";
import { relativeTime } from "@/lib/time";
import { useUiStore } from "@/store/ui";
import { Cell } from "./Cell";
import { useDatabase } from "./context";
import { PropertyIcon } from "./icons";
import { deleteRow, duplicateRow, setCell, updateRow } from "./ops";
import { titleProperty } from "./values";

/** Détail d'une ligne : toutes ses propriétés et des notes libres. */
export function RowDrawer({ rowId }: { rowId: string | null }) {
  const { db, change } = useDatabase();
  const setOpenRow = useUiStore((s) => s.setOpenRow);
  const row = db.rows.find((r) => r.id === rowId);
  const title = titleProperty(db);
  const close = () => setOpenRow(null);

  return (
    <AnimatePresence>
      {row && (
        <>
          <motion.div className="drawer-backdrop" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} onClick={close} />
          <motion.aside
            key={row.id}
            className="drawer row-drawer"
            initial={{ x: 40, opacity: 0 }}
            animate={{ x: 0, opacity: 1 }}
            exit={{ x: 40, opacity: 0 }}
            onKeyDown={(e) => e.key === "Escape" && close()}
          >
            <header className="drawer-head">
              <span className="faint">Fiche</span>
              <span className="spacer" />
              <button className="icon-btn" title="Dupliquer" onClick={() => change((d) => duplicateRow(d, row.id))}>
                <Copy size={15} />
              </button>
              <button
                className="icon-btn"
                title="Supprimer"
                onClick={() => {
                  if (confirm("Supprimer cette ligne ?")) {
                    change((d) => deleteRow(d, row.id));
                    close();
                  }
                }}
              >
                <Trash2 size={15} />
              </button>
              <button className="icon-btn" onClick={close} aria-label="Fermer">
                <X size={16} />
              </button>
            </header>
            <div className="drawer-body">
              <input
                className="row-title"
                autoFocus={!row.cells[title.id]}
                placeholder="Sans titre"
                defaultValue={String(row.cells[title.id] ?? "")}
                onBlur={(e) => change((d) => setCell(d, row.id, title.id, e.target.value.trim() || null))}
                onKeyDown={(e) => e.key === "Enter" && e.currentTarget.blur()}
              />
              <div className="row-props">
                {db.properties
                  .filter((p) => p.id !== title.id)
                  .map((p) => (
                    <div key={p.id} className="row-prop">
                      <span className="row-prop-label">
                        <PropertyIcon type={p.type} /> {p.name}
                      </span>
                      <div className="row-prop-value">
                        <Cell row={row} property={p} variant="form" />
                      </div>
                    </div>
                  ))}
              </div>
              <label className="field">
                <span>Notes</span>
                <textarea
                  className="input"
                  rows={8}
                  placeholder="Détails, liens, compte rendu…"
                  defaultValue={row.notes ?? ""}
                  onBlur={(e) => change((d) => updateRow(d, row.id, { notes: e.target.value }))}
                />
              </label>
              <p className="faint row-dates">
                Créée {relativeTime(row.createdAt)} · modifiée {relativeTime(row.updatedAt)}
              </p>
            </div>
          </motion.aside>
        </>
      )}
    </AnimatePresence>
  );
}
