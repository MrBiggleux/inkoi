import type { Page, PageKind } from '@/lib/types';
import type { DatabaseContent } from '@/features/database/model';
import type { SheetContent } from '@/features/spreadsheet/model';
import type { PMMark, PMNode } from './prosemirror';

// Données de test partagées par les tests d'export.

export function makePage(
  kind: PageKind,
  content: unknown,
  title = "Réunion d'équipe",
  icon: string | null = '📝',
): Page {
  return {
    id: 'p1',
    parentId: null,
    title,
    icon,
    kind,
    position: 0,
    content,
    schema: 1,
    createdAt: '2026-10-20T08:00:00Z',
    updatedAt: '2026-10-20T08:00:00Z',
  };
}

const t = (text: string, ...marks: PMMark[]): PMNode => ({ type: 'text', text, marks });
const p = (...content: PMNode[]): PMNode => ({ type: 'paragraph', content });
const li = (...content: PMNode[]): PMNode => ({ type: 'listItem', content });
const task = (checked: boolean, ...content: PMNode[]): PMNode => ({
  type: 'taskItem',
  attrs: { checked },
  content,
});

export const SAMPLE_DOC: PMNode = {
  type: 'doc',
  content: [
    { type: 'heading', attrs: { level: 1 }, content: [t('Ordre du jour')] },
    p(
      t('Texte '),
      t('gras', { type: 'bold' }),
      t(', '),
      t('italique', { type: 'italic' }),
      t(', '),
      t('barré', { type: 'strike' }),
      t(', '),
      t('souligné', { type: 'underline' }),
      t(', '),
      t('m'),
      t('2', { type: 'superscript' }),
      t(', H'),
      t('2', { type: 'subscript' }),
      t('O, '),
      t('surligné', { type: 'highlight' }),
      t(', '),
      t('code', { type: 'code' }),
      t(' et un '),
      t('lien', { type: 'link', attrs: { href: 'https://notylus.app' } }),
      t('.'),
    ),
    p(t('Ligne 1'), { type: 'hardBreak' }, t('Ligne 2 avec <balise> & "guillemets"')),
    { type: 'heading', attrs: { level: 2 }, content: [t('Listes')] },
    {
      type: 'bulletList',
      content: [
        li(p(t('Premier point'))),
        li(p(t('Deuxième point')), { type: 'bulletList', content: [li(p(t('Sous-point')))] }),
      ],
    },
    {
      type: 'orderedList',
      attrs: { start: 3 },
      content: [
        li(p(t('Trois'))),
        li(p(t('Quatre')), { type: 'orderedList', content: [li(p(t('Imbriqué')))] }),
      ],
    },
    {
      type: 'taskList',
      content: [
        task(true, p(t('Préparer les slides'))),
        task(false, p(t('Envoyer le compte rendu'))),
      ],
    },
    { type: 'heading', attrs: { level: 3 }, content: [t('Divers')] },
    { type: 'blockquote', content: [p(t('Une citation inspirante.'))] },
    {
      type: 'codeBlock',
      attrs: { language: 'ts' },
      content: [t('const total = prix * 2;\nconsole.log("ok");')],
    },
    { type: 'horizontalRule' },
    { type: 'calc', attrs: { expr: '2 + 3 * 4' } },
    { type: 'mysteryBlock', content: [p(t("Contenu d'un nœud inconnu"))] },
  ],
};

export const SAMPLE_DATABASE: DatabaseContent = {
  properties: [
    { id: 'name', name: 'Nom', type: 'title' },
    {
      id: 'status',
      name: 'Statut',
      type: 'select',
      options: [
        { id: 'todo', name: 'À faire', color: 'gray' },
        { id: 'done', name: 'Terminé', color: 'green' },
      ],
    },
    {
      id: 'tags',
      name: 'Étiquettes',
      type: 'multiSelect',
      options: [
        { id: 'a', name: 'Urgent', color: 'red' },
        { id: 'b', name: 'Client', color: 'blue' },
      ],
    },
    { id: 'due', name: 'Échéance', type: 'date' },
    { id: 'ok', name: 'Validé', type: 'checkbox' },
    { id: 'price', name: 'Prix', type: 'number' },
    { id: 'qty', name: 'Quantité', type: 'number' },
    { id: 'total', name: 'Total', type: 'formula', formula: 'prop("Prix") * prop("Quantité")' },
    { id: 'secret', name: 'Interne', type: 'text' },
  ],
  rows: [
    {
      id: 'r1',
      cells: {
        name: 'Devis; client',
        status: 'done',
        tags: ['a', 'b'],
        due: '2026-10-21',
        ok: true,
        price: 12,
        qty: 3,
      },
      createdAt: '',
      updatedAt: '',
    },
    {
      id: 'r2',
      cells: { name: 'Relance', status: 'todo', tags: [], ok: false, price: 5, qty: 2 },
      createdAt: '',
      updatedAt: '',
    },
  ],
  views: [{ id: 'v1', name: 'Tableau', type: 'table', hidden: ['secret'] }],
  activeViewId: 'v1',
};

export const SAMPLE_SHEET: SheetContent = {
  cells: {
    A1: { v: 'Article', bold: true },
    B1: { v: 'Prix', bold: true },
    C1: { v: 'Qté', bold: true },
    D1: { v: 'Total', bold: true },
    A2: { v: 'Stylo' },
    B2: { v: '2' },
    C2: { v: '10' },
    D2: { v: '=B2*C2' },
    A3: { v: 'Cahier' },
    B3: { v: '4' },
    C3: { v: '3' },
    D3: { v: '=B3*C3' },
    A4: { v: 'Total', bold: true },
    D4: { v: '=SOMME(D2:D3)', bold: true },
  },
  rows: 50,
  cols: 12,
  charts: [],
};

export const SAMPLE_NOTEBOOK = {
  paper: 'grid',
  paperColor: 'cream',
  strokes: [
    {
      id: 's1',
      tool: 'pen',
      color: '#1d3b8f',
      size: 4,
      points: Array.from({ length: 30 }, (_, i) => ({
        x: 120 + i * 20,
        y: 300 + Math.sin(i / 3) * 40,
        p: 0.5,
      })),
    },
    {
      id: 's2',
      tool: 'highlighter',
      color: '#ffd400',
      size: 24,
      points: [
        { x: 120, y: 500, p: 0.5 },
        { x: 700, y: 500, p: 0.5 },
      ],
    },
  ],
};
