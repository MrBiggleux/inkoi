import { useCallback, useMemo, useRef, useState } from "react";
import { useDebouncedCallback } from "@/lib/hooks";
import type { Page } from "@/lib/types";
import { useAgenda } from "@/store/agenda";
import { useUiStore } from "@/store/ui";
import { useWorkspace } from "@/store/workspace";
import { BoardView } from "./BoardView";
import { CalendarView } from "./CalendarView";
import { DatabaseContext, type DatabaseContextValue } from "./context";
import type { DatabaseContent } from "./model";
import { activeView, readDatabase, visibleRows } from "./ops";
import { RowDrawer } from "./RowDrawer";
import { TableView } from "./TableView";
import { Toolbar } from "./Toolbar";
import "./database.css";

export function DatabaseView({ page }: { page: Page }) {
  const update = useWorkspace((s) => s.update);
  const [db, setDb] = useState<DatabaseContent>(() => readDatabase(page.content));
  const dbRef = useRef(db);
  const [search, setSearch] = useState("");
  const { openRow, setOpenRow } = useUiStore();

  const save = useDebouncedCallback((content: DatabaseContent) => {
    void update(page.id, { content });
    useAgenda.getState().updateDatabase(page.id, content);
  }, 500);

  // Les modifications partent de la dernière version (ref) : plusieurs changements
  // rapprochés ne s'écrasent pas, et la sauvegarde reste hors du rendu.
  const change = useCallback(
    (fn: (current: DatabaseContent) => DatabaseContent) => {
      const next = fn(dbRef.current);
      if (next === dbRef.current) return;
      dbRef.current = next;
      setDb(next);
      save(next);
    },
    [save],
  );

  const view = activeView(db);
  const rows = useMemo(() => visibleRows(db, view, search), [db, view, search]);
  const context = useMemo<DatabaseContextValue>(
    () => ({ pageId: page.id, db, view, rows, change, openRow: (rowId) => setOpenRow({ pageId: page.id, rowId }) }),
    [page.id, db, view, rows, change, setOpenRow],
  );

  return (
    <DatabaseContext.Provider value={context}>
      <div className="database">
        <Toolbar search={search} onSearch={setSearch} />
        {view.type === "table" && <TableView />}
        {view.type === "board" && <BoardView />}
        {view.type === "calendar" && <CalendarView />}
        {view.type !== "calendar" && rows.length === 0 && (
          <p className="faint db-empty">{search || view.filters?.length ? "Aucune ligne ne correspond." : "Aucune ligne pour l'instant."}</p>
        )}
      </div>
      <RowDrawer rowId={openRow?.pageId === page.id ? openRow.rowId : null} />
    </DatabaseContext.Provider>
  );
}
