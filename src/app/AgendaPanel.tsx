import { Bell, CalendarClock, Check } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { PageIcon } from '@/components/PageIcon';
import { setMentionDone } from '@/features/editor/docAgenda';
import {
  BUCKET_LABELS,
  bucketOf,
  setRowDone,
  type AgendaBucket,
  type AgendaItem,
} from '@/features/database/agenda';
import type { DatabaseContent } from '@/features/database/model';
import { formatDate } from '@/features/database/values';
import { storage } from '@/lib/storage';
import { useAgenda } from '@/store/agenda';
import { useUiStore } from '@/store/ui';
import { useWorkspace } from '@/store/workspace';

const ORDER: AgendaBucket[] = ['overdue', 'today', 'tomorrow', 'week', 'later', 'done'];

/** Panneau « Tâches et rappels » : toutes les échéances des bases de données. */
export function AgendaPanel() {
  const { items, loadAll } = useAgenda();
  const { pages, open, updateContent } = useWorkspace();
  const { setOpenRow, setTemplatesOpen, closeSidebarOnMobile } = useUiStore();
  const [showDone, setShowDone] = useState(false);

  useEffect(() => void loadAll(), [loadAll]);

  const groups = useMemo(() => {
    const now = new Date();
    const sorted = [...items].sort((a, b) => a.date.localeCompare(b.date));
    return ORDER.map((bucket) => ({
      bucket,
      items: sorted.filter((i) => bucketOf(i, now) === bucket),
    })).filter((g) => g.items.length > 0 && (showDone || g.bucket !== 'done'));
  }, [items, showDone]);

  const toggleDone = async (item: AgendaItem) => {
    const page = await storage.getPage(item.pageId);
    // Date écrite dans un document : la tâche qui la contient est cochée.
    if (item.propertyId === 'mention') {
      const content = setMentionDone(page.content, item.rowId, !item.done);
      await updateContent(item.pageId, content);
      useAgenda.getState().updateDocument(item.pageId, content);
      return;
    }
    const db = setRowDone(page.content as DatabaseContent, item.rowId, !item.done);
    await updateContent(item.pageId, db);
    useAgenda.getState().updateDatabase(item.pageId, db);
  };

  return (
    <div className="side-panel">
      <header className="side-head">
        <h2>Tâches et rappels</h2>
        <button className={`chip${showDone ? ' on' : ''}`} onClick={() => setShowDone((v) => !v)}>
          <Check size={12} /> Terminées
        </button>
      </header>
      <div className="agenda-scroll">
        {groups.length === 0 && (
          <div className="agenda-empty">
            <CalendarClock size={28} className="faint" />
            <p>Aucune échéance.</p>
            <p className="muted">
              Ajoutez une date à une ligne de base de données pour la voir ici, avec un rappel si
              besoin.
            </p>
            <button className="btn small primary" onClick={() => setTemplatesOpen(true)}>
              Créer une liste de tâches
            </button>
          </div>
        )}
        {groups.map(({ bucket, items: bucketItems }) => (
          <section key={bucket} className={`agenda-group bucket-${bucket}`}>
            <h3>
              {BUCKET_LABELS[bucket]} <span className="faint">{bucketItems.length}</span>
            </h3>
            {bucketItems.map((item) => {
              const page = pages.find((p) => p.id === item.pageId);
              return (
                <div
                  key={`${item.rowId}:${item.propertyId}`}
                  className={`agenda-item${item.done ? ' done' : ''}`}
                >
                  <button
                    className="check"
                    aria-label={item.done ? 'Marquer à faire' : 'Marquer terminé'}
                    onClick={() => void toggleDone(item)}
                  >
                    {item.done && <Check size={12} />}
                  </button>
                  <button
                    className="agenda-main"
                    onClick={() => {
                      open(item.pageId);
                      if (item.propertyId !== 'mention')
                        setOpenRow({ pageId: item.pageId, rowId: item.rowId });
                      closeSidebarOnMobile();
                    }}
                  >
                    <span className="agenda-title">{item.title}</span>
                    <span className="agenda-meta">
                      <span className="agenda-date">{formatDate(item.date)}</span>
                      {item.reminder !== 'none' && !item.done && <Bell size={11} />}
                      {page && (
                        <span className="agenda-source">
                          <PageIcon kind={page.kind} icon={page.icon} size={11} />{' '}
                          {page.title || 'Sans titre'}
                        </span>
                      )}
                    </span>
                  </button>
                </div>
              );
            })}
          </section>
        ))}
      </div>
    </div>
  );
}
