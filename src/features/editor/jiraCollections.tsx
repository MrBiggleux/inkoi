import { mergeAttributes, Node } from '@tiptap/core';
import { NodeViewWrapper, ReactNodeViewRenderer, type NodeViewProps } from '@tiptap/react';
import { lazy, Suspense } from 'react';
import { DEFAULT_COLUMNS } from '@/features/jira/columns';
import { t } from '@/i18n';
import type { JiraIssue } from '@/lib/jira';

// Vues chargées à la demande : une page sans liste ni tableau Jira ne charge pas leur code.
const JiraListView = lazy(() =>
  import('@/features/jira/JiraListView').then((m) => ({ default: m.JiraListView })),
);
const JiraBoardView = lazy(() =>
  import('@/features/jira/JiraBoardView').then((m) => ({ default: m.JiraBoardView })),
);

const Loading = () => (
  <NodeViewWrapper className="jira-block">
    <div className="jira-card loading" contentEditable={false}>
      <div className="skeleton title" />
      <div className="skeleton" />
    </div>
  </NodeViewWrapper>
);

function LazyListView(props: NodeViewProps) {
  return (
    <Suspense fallback={<Loading />}>
      <JiraListView {...props} />
    </Suspense>
  );
}

function LazyBoardView(props: NodeViewProps) {
  return (
    <Suspense fallback={<Loading />}>
      <JiraBoardView {...props} />
    </Suspense>
  );
}

/** Texte de secours (presse-papiers, HTML) : une ligne par ticket. */
const issueLines = (issues: JiraIssue[]) =>
  issues.map((i) => `${i.key} — ${i.summary}${i.status ? ` (${i.status.name})` : ''}`).join('\n');

/**
 * Bloc « Liste Jira » : tickets d'un filtre enregistré, d'une requête JQL ou « Mes tickets ».
 * Le dernier résultat est enregistré dans le document (affichage hors ligne, exports).
 */
export const JiraListBlock = Node.create({
  name: 'jiraList',
  group: 'block',
  atom: true,
  draggable: true,
  selectable: true,

  addAttributes() {
    return {
      /** `{ kind: 'jql', jql }`, `{ kind: 'filter', filterId, name }` ou `{ kind: 'mine' }`. */
      source: { default: null },
      siteId: { default: null },
      columns: { default: DEFAULT_COLUMNS },
      /** Tri choisi dans l'en-tête ; `null` : ordre de Jira. */
      sort: { default: null },
      /** `{ issues, truncated, fetchedAt }` : dernier résultat connu. */
      result: { default: null },
      error: { default: null },
    };
  },

  parseHTML() {
    return [{ tag: 'div[data-jira-list]' }];
  },

  renderHTML({ node, HTMLAttributes }) {
    const issues = (node.attrs.result as { issues: JiraIssue[] } | null)?.issues ?? [];
    return [
      'div',
      mergeAttributes(HTMLAttributes, { 'data-jira-list': '' }),
      issueLines(issues) || t('editor.jira.listFallback'),
    ];
  },

  addNodeView() {
    return ReactNodeViewRenderer(LazyListView);
  },
});

/** Bloc « Tableau Jira » : colonnes d'un tableau Scrum ou Kanban d'un projet. */
export const JiraBoardBlock = Node.create({
  name: 'jiraBoard',
  group: 'block',
  atom: true,
  draggable: true,
  selectable: true,

  addAttributes() {
    return {
      boardId: { default: null },
      boardName: { default: null },
      siteId: { default: null },
      /** `{ board, fetchedAt }` : dernière version connue du tableau. */
      result: { default: null },
      error: { default: null },
    };
  },

  parseHTML() {
    return [{ tag: 'div[data-jira-board]' }];
  },

  renderHTML({ node, HTMLAttributes }) {
    const board = (node.attrs.result as { board: { columns: { issues: JiraIssue[] }[] } } | null)
      ?.board;
    return [
      'div',
      mergeAttributes(HTMLAttributes, { 'data-jira-board': String(node.attrs.boardId ?? '') }),
      board ? issueLines(board.columns.flatMap((c) => c.issues)) : t('editor.jira.boardFallback'),
    ];
  },

  addNodeView() {
    return ReactNodeViewRenderer(LazyBoardView);
  },
});
