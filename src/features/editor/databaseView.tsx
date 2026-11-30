import { mergeAttributes, Node } from '@tiptap/core';
import { NodeViewWrapper, ReactNodeViewRenderer, type ReactNodeViewProps } from '@tiptap/react';
import { ExternalLink, Plus, Table2 } from 'lucide-react';
import { lazy, Suspense, useEffect, useMemo, useState } from 'react';
import { PageIcon } from '@/components/PageIcon';
import type { DatabaseContent, ViewType } from '@/features/database/model';
import { addView, readDatabase } from '@/features/database/ops';
import { backend } from '@/lib/backend';
import { isReadOnlyPage } from '@/lib/pageKinds';
import type { Page } from '@/lib/types';
import { useWorkspace } from '@/store/workspace';
import { currentPageId } from './pageLinks';
import { useT } from '@/i18n';
import { pageOpener } from '@/app/pageOpener';

const DatabaseView = lazy(() =>
  import('@/features/database/DatabaseView').then((m) => ({ default: m.DatabaseView })),
);

/** Vue de ce type dans la base (créée au besoin) : identifiant et contenu à enregistrer. */
export function ensureView(
  content: unknown,
  type: ViewType | null,
): { db: DatabaseContent; viewId: string | null } {
  const db = readDatabase(content);
  if (!type) return { db, viewId: null };
  const existing = db.views.find((v) => v.type === type);
  if (existing) return { db, viewId: existing.id };
  const next = addView(db, type);
  return { db: next, viewId: next.views.at(-1)!.id };
}

function Picker({
  prefer,
  onPick,
  onCreate,
}: {
  prefer: ViewType | null;
  onPick: (id: string) => void;
  onCreate: () => void;
}) {
  // Sélection de la liste entière puis filtre : un sélecteur qui renvoie un nouveau tableau
  // à chaque appel ferait boucler le rendu (Zustand 5).
  const t = useT();
  const pages = useWorkspace((s) => s.pages);
  const databases = useMemo(() => pages.filter((p) => p.kind === 'database'), [pages]);
  return (
    <div className="db-inline-picker">
      <p>
        <Table2 size={15} /> {t(`editor.database.pick.${prefer ?? 'any'}`)}
      </p>
      <div className="db-inline-choices">
        {databases.map((p) => (
          <button key={p.id} type="button" className="btn small" onClick={() => onPick(p.id)}>
            <PageIcon kind={p.kind} icon={p.icon} size={14} /> {p.title || t('editor.untitled')}
          </button>
        ))}
        <button type="button" className="btn small primary" onClick={onCreate}>
          <Plus size={14} /> {t('editor.database.newDatabase')}
        </button>
      </div>
    </div>
  );
}

/** Vue du bloc. Exportée pour son test : l'application ne la monte que par `DatabaseInline`. */
export function DatabaseInlineView({
  node,
  updateAttributes,
  editor,
  selected,
}: ReactNodeViewProps) {
  const t = useT();
  const pageId = node.attrs.pageId as string | null;
  const prefer = (node.attrs.prefer as ViewType | null) ?? null;
  const summary = useWorkspace((s) => s.pages.find((p) => p.id === pageId));
  const revision = useWorkspace((s) => (pageId ? (s.revisions[pageId] ?? 0) : 0));
  /*
   * La base lue, avec sa révision au moment de la lecture : c'est elle qui remonte la vue quand
   * la base change ailleurs (case cochée dans le panneau Tâches, synchronisation). La révision
   * courante ne convient pas : elle monte avant que la base soit relue, et la vue remontée
   * repartait de l'ancien contenu, enregistré ensuite par-dessus le nouveau comme s'il était à
   * jour (`usePageSaver` lit la révision au montage). Même règle que dans `PageView`.
   */
  const [loaded, setLoaded] = useState<{ page: Page; revision: number } | null>(null);
  const page = loaded?.page ?? null;

  useEffect(() => {
    if (!pageId) return;
    let cancelled = false;
    void backend.getPage(pageId).then(
      (p) => !cancelled && setLoaded({ page: p, revision }),
      () => !cancelled && setLoaded(null),
    );
    return () => {
      cancelled = true;
    };
  }, [pageId, revision]);

  /** Choisit la base ; une vue du type demandé (kanban…) est ajoutée si elle n'existe pas. */
  const pick = async (id: string) => {
    const source = await backend.getPage(id);
    // Base d'une version plus récente : citée telle quelle, sans lui ajouter de vue.
    if (isReadOnlyPage(source)) return updateAttributes({ pageId: id, viewId: null });
    const { db, viewId } = ensureView(source.content, prefer);
    if (db !== source.content) await useWorkspace.getState().update(id, { content: db });
    updateAttributes({ pageId: id, viewId });
  };

  const create = async () => {
    const created = await useWorkspace
      .getState()
      .create(
        'database',
        currentPageId(editor),
        { title: t('editor.database.newDatabase') },
        { open: false },
      );
    await pick(created.id);
  };

  if (!pageId) {
    return (
      <NodeViewWrapper className="db-inline empty" contentEditable={false}>
        <Picker prefer={prefer} onPick={(id) => void pick(id)} onCreate={() => void create()} />
      </NodeViewWrapper>
    );
  }

  return (
    <NodeViewWrapper
      className={`db-inline${selected ? ' is-selected' : ''}`}
      contentEditable={false}
    >
      <div className="db-inline-head">
        <button
          type="button"
          className="db-inline-title"
          {...(pageId ? pageOpener(pageId) : {})}
          title={t('editor.database.open')}
        >
          {summary ? <PageIcon kind="database" icon={summary.icon} size={16} /> : null}
          {summary ? summary.title || t('editor.untitled') : t('editor.database.deleted')}
          {summary && <ExternalLink size={13} />}
        </button>
      </div>
      {summary && page && isReadOnlyPage(page) ? (
        // Base d'une version plus récente (#94, ADR 0020 §7) : aucune vue modifiable ici ; le
        // titre mène à la page, qui la montre en lecture seule.
        <p className="faint">{t('pages.readOnly.embedded')}</p>
      ) : summary && loaded ? (
        <Suspense fallback={<div className="loading-bar" />}>
          <DatabaseView
            key={`${loaded.page.id}:${loaded.revision}`}
            page={loaded.page}
            viewId={node.attrs.viewId}
            onViewChange={(viewId) => updateAttributes({ viewId })}
          />
        </Suspense>
      ) : summary ? (
        <div className="loading-bar" />
      ) : (
        <p className="faint">{t('editor.database.deletedNotice')}</p>
      )}
    </NodeViewWrapper>
  );
}

/** Vue d'une base de données existante (tableau, kanban, calendrier) au milieu d'un document. */
export const DatabaseInline = Node.create({
  name: 'databaseView',
  group: 'block',
  atom: true,
  draggable: true,

  addAttributes() {
    return {
      pageId: { default: null },
      viewId: { default: null },
      /** Type de vue demandé à l'insertion (« / Kanban de base »). */
      prefer: { default: null },
    };
  },

  parseHTML() {
    return [
      {
        tag: 'div[data-type="database-view"]',
        getAttrs: (el) => ({ pageId: el.getAttribute('data-page') }),
      },
    ];
  },

  renderHTML({ node, HTMLAttributes }) {
    return [
      'div',
      mergeAttributes(HTMLAttributes, {
        'data-type': 'database-view',
        'data-page': node.attrs.pageId,
      }),
    ];
  },

  addNodeView() {
    return ReactNodeViewRenderer(DatabaseInlineView, {
      // Les champs et menus de la base gardent leurs touches et leurs clics.
      stopEvent: ({ event }) => !(event.type.startsWith('drag') || event.type === 'drop'),
    });
  },
});
