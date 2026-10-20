import { AnimatePresence, motion } from "motion/react";
import { Suspense, lazy, useEffect, useState } from "react";
import { PageIcon } from "@/components/PageIcon";
import { storage } from "@/lib/storage";
import type { Page } from "@/lib/types";
import { useUiStore } from "@/store/ui";
import { useWorkspace } from "@/store/workspace";
import { FolderView } from "./FolderView";
import { PageHeader } from "./PageHeader";

// Chargés à la demande : chaque éditeur n'est téléchargé qu'à sa première utilisation.
const DocumentEditor = lazy(() => import("@/features/editor/DocumentEditor").then((m) => ({ default: m.DocumentEditor })));
const NotebookEditor = lazy(() => import("@/features/ink/NotebookEditor").then((m) => ({ default: m.NotebookEditor })));
const DatabaseView = lazy(() => import("@/features/database/DatabaseView").then((m) => ({ default: m.DatabaseView })));
const SpreadsheetView = lazy(() => import("@/features/spreadsheet/SpreadsheetView").then((m) => ({ default: m.SpreadsheetView })));

function Editor({ page }: { page: Page }) {
  switch (page.kind) {
    case "document":
      return <DocumentEditor page={page} />;
    case "notebook":
      return <NotebookEditor page={page} />;
    case "database":
      return <DatabaseView page={page} />;
    case "spreadsheet":
      return <SpreadsheetView page={page} />;
    case "folder":
      return <FolderView page={page} />;
  }
}

export function PageView() {
  const currentId = useWorkspace((s) => s.currentId);
  const revision = useWorkspace((s) => (currentId ? (s.revisions[currentId] ?? 0) : 0));
  const create = useWorkspace((s) => s.create);
  const setTemplatesOpen = useUiStore((s) => s.setTemplatesOpen);
  const [page, setPage] = useState<Page | null>(null);

  useEffect(() => {
    let cancelled = false;
    if (!currentId) setPage(null);
    else void storage.getPage(currentId).then((p) => !cancelled && setPage(p));
    return () => {
      cancelled = true;
    };
  }, [currentId, revision]);

  const wide = page?.kind === "database" || page?.kind === "spreadsheet" || page?.kind === "folder";

  return (
    <div className="page-scroll">
      <AnimatePresence mode="wait">
        {page ? (
          <motion.article
            key={`${page.id}:${revision}`}
            className={`page page-${page.kind}${wide ? " wide" : ""}`}
            initial={{ opacity: 0, y: 8 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -4 }}
          >
            <PageHeader page={page} />
            <Suspense fallback={<div className="loading-bar" />}>
              <Editor page={page} />
            </Suspense>
          </motion.article>
        ) : (
          <motion.div key="empty" className="empty-state" initial={{ opacity: 0 }} animate={{ opacity: 1 }}>
            <img src="/icon.svg" alt="" />
            <h1>Aucune page ouverte</h1>
            <p className="muted">Créez une page vierge ou partez d'un modèle.</p>
            <div className="row">
              {(["document", "notebook", "database", "spreadsheet"] as const).map((kind) => (
                <button key={kind} className="btn" onClick={() => create(kind)}>
                  <PageIcon kind={kind} size={15} /> {kind === "document" ? "Document" : kind === "notebook" ? "Carnet" : kind === "database" ? "Base" : "Tableur"}
                </button>
              ))}
              <button className="btn primary" onClick={() => setTemplatesOpen(true)}>
                Modèles…
              </button>
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
