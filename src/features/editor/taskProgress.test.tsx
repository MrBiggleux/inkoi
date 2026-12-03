// Avancement des tâches : compte des cases d'un bloc (à tous les niveaux), compteur sur le titre
// d'un bloc dépliant, rappel dans l'en-tête de la page.
import { Editor, type JSONContent } from '@tiptap/core';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, describe, expect, it } from 'vitest';
import { documentExtensions } from './extensions';
import { PageTaskProgress } from './TaskProgressBadge';
import { t } from '@/i18n';
import { documentTasks } from '@/lib/tasks';
import { useLanguageStore } from '@/store/language';
import { countTasks, taskLabel, taskText, TaskProgressFeed, usePageTasks } from './taskProgress';

const p = (text = ''): JSONContent => ({
  type: 'paragraph',
  content: text ? [{ type: 'text', text }] : [],
});
const task = (checked: boolean, ...content: JSONContent[]): JSONContent => ({
  type: 'taskItem',
  attrs: { checked },
  content: content.length ? content : [p('Tâche')],
});
const tasks = (...content: JSONContent[]): JSONContent => ({ type: 'taskList', content });
const callout = (...content: JSONContent[]): JSONContent => ({ type: 'callout', content });
const details = (title: string, open: boolean, ...content: JSONContent[]): JSONContent => ({
  type: 'details',
  attrs: { open },
  content: [
    { type: 'detailsSummary', content: title ? [{ type: 'text', text: title }] : [] },
    { type: 'detailsContent', content },
  ],
});
const bullet = (kind: string, state: string): JSONContent => ({
  type: 'bulletEntry',
  attrs: { kind, state },
  content: [p('Puce')],
});

const editors: Editor[] = [];
afterEach(() => {
  editors.splice(0).forEach((editor) => editor.destroy());
  useLanguageStore.setState({ language: 'fr' });
});

function open(pageId: string, ...content: JSONContent[]) {
  const element = document.createElement('div');
  document.body.append(element);
  const editor = new Editor({
    element,
    extensions: [...documentExtensions(pageId), TaskProgressFeed.configure({ pageId })],
    content: { type: 'doc', content },
  });
  editors.push(editor);
  return editor;
}

/** Compteurs affichés, dans l'ordre du document : texte et libellé accessible. */
const shown = (editor: Editor) =>
  [
    ...editor.view.dom.querySelectorAll<HTMLElement>(
      '[data-type="details"] > .task-progress-slot > .task-progress',
    ),
  ].map((el) => el.textContent);

/** Position de la n-ième case à cocher du document. */
function taskAt(editor: Editor, index: number): number {
  const found: number[] = [];
  editor.state.doc.descendants((node, pos) => {
    if (node.type.name === 'taskItem') found.push(pos);
  });
  return found[index];
}
const check = (editor: Editor, index: number, checked = true) =>
  editor.view.dispatch(editor.state.tr.setNodeAttribute(taskAt(editor, index), 'checked', checked));

describe('compte des cases d’un bloc', () => {
  it('toutes les cases, à tous les niveaux : sous-tâches, encadré, bloc dépliant imbriqué', () => {
    const editor = open(
      'A',
      tasks(task(true), task(false, p('Mère'), tasks(task(true), task(false)))),
      callout(p('E'), details('D', true, tasks(task(true)), callout(tasks(task(false))))),
      p('Fin'),
    );
    expect(countTasks(editor.state.doc)).toEqual({ done: 3, total: 6 });
  });

  it('les puces de tâche du journal comptent, faites ou à faire ; pas les notes ni les tâches migrées', () => {
    const editor = open('A', {
      type: 'bulletLog',
      content: [
        bullet('task', 'open'),
        bullet('task', 'done'),
        bullet('task', 'migrated'),
        bullet('note', 'open'),
      ],
    });
    expect(countTasks(editor.state.doc)).toEqual({ done: 1, total: 2 });
  });

  it('une puce de tâche vide ne compte pas, comme dans l’index des tâches (registre tout juste créé)', () => {
    const empty: JSONContent = {
      type: 'bulletEntry',
      attrs: { kind: 'task', state: 'open' },
      content: [p()],
    };
    const blank: JSONContent = {
      type: 'bulletEntry',
      attrs: { kind: 'task', state: 'open' },
      content: [p('   ')],
    };
    const log = open('A', { type: 'bulletLog', content: [empty] });
    expect(countTasks(log.state.doc)).toEqual({ done: 0, total: 0 });
    const mixed = open('A', {
      type: 'bulletLog',
      content: [empty, blank, bullet('task', 'done'), bullet('task', 'open')],
    });
    expect(countTasks(mixed.state.doc)).toEqual({ done: 1, total: 2 });
    // Une puce vide qui porte des puces remplies ne compte que les siennes.
    const parent = open('A', {
      type: 'bulletLog',
      content: [
        { ...empty, content: [p(), { type: 'bulletLog', content: [bullet('task', 'done')] }] },
      ],
    });
    expect(countTasks(parent.state.doc)).toEqual({ done: 1, total: 1 });
  });

  // Une seule règle pour « puce vide » : celle de l'index des tâches (le texte de sa ligne, espaces
  // resserrées, ou une date sur la ligne). Le compteur n'affiche pas une tâche que la vue Tâches
  // ne voit pas.
  const text = (value: string): JSONContent => ({ type: 'text', text: value });
  const pageMention = (title: string): JSONContent => ({
    type: 'pageMention',
    attrs: { pageId: 'P9', title },
  });
  it.each([
    ['ligne vide', [], 0],
    ['espaces seules', [text('   ')], 0],
    ['saut de ligne seul (Maj + Entrée)', [{ type: 'hardBreak' }], 0],
    [
      'note de bas de page seule',
      [{ type: 'footnote', attrs: { content: [p('Texte de la note')] } }],
      0,
    ],
    ['mention de page sans titre', [pageMention('')], 0],
    ['mention de page titrée', [pageMention('Projet')], 1],
    ['mention de personne', [{ type: 'personMention', attrs: { name: 'Ana' } }], 1],
    ['date seule', [{ type: 'dateMention', attrs: { id: 'd1', date: '2026-12-24' } }], 1],
    ['date sans jour', [{ type: 'dateMention', attrs: { id: 'd2', date: '' } }], 0],
    ['texte', [text('Appeler')], 1],
    ['texte après un saut de ligne', [{ type: 'hardBreak' }, text('Appeler')], 1],
  ] as [string, JSONContent[], number][])(
    'puce de tâche, %s : le compteur et l’index des tâches disent la même chose',
    (_name, line, expected) => {
      const editor = open('A', {
        type: 'bulletLog',
        content: [
          {
            type: 'bulletEntry',
            attrs: { kind: 'task', state: 'open' },
            content: [{ type: 'paragraph', content: line }],
          },
        ],
      });
      // Le contenu tel que l'éditeur le garde : ce que l'index lit dans la page enregistrée.
      const saved = editor.getJSON();
      expect(JSON.stringify(saved)).toContain('"bulletEntry"');
      for (const inline of line) expect(JSON.stringify(saved)).toContain(`"${inline.type}"`);
      const listed = documentTasks('A', saved, '2026-12-03').length;
      expect(listed).toBe(expected);
      expect(countTasks(editor.state.doc).total).toBe(listed);
    },
  );

  it('sans case : zéro ; un bloc qui n’a pas changé n’est pas recompté', () => {
    const editor = open('A', p('Texte'), tasks(task(false)), p('Fin'));
    expect(countTasks(editor.state.doc.child(0))).toEqual({ done: 0, total: 0 });
    const list = editor.state.doc.child(1);
    const before = countTasks(list);
    editor.commands.insertContentAt(1, 'Du texte ailleurs. ');
    // Le même nœud (ProseMirror partage ce qui n'a pas changé) : le même résultat, sans parcours.
    expect(editor.state.doc.child(1)).toBe(list);
    expect(countTasks(editor.state.doc.child(1))).toBe(before);
  });
});

describe('compteur sur le titre d’un bloc dépliant', () => {
  it('affiché que le bloc soit ouvert ou fermé, avec son libellé ; rien sans case', () => {
    const editor = open(
      'A',
      details('Ouvert', true, tasks(task(true), task(false), task(false))),
      details('Fermé', false, tasks(task(true), task(true))),
      details('Sans case', true, p('Texte')),
    );
    expect(shown(editor)).toEqual(['1/3', '2/2']);
    const first = editor.view.dom.querySelector<HTMLElement>('.task-progress');
    expect(first?.getAttribute('role')).toBe('img');
    expect(first?.getAttribute('aria-label')).toBe('Tâches terminées : 1 sur 3 (33 %)');
    expect(first?.title).toBe('Tâches terminées : 1 sur 3 (33 %)');
    expect(first?.parentElement?.getAttribute('contenteditable')).toBe('false');
    expect(first?.style.getPropertyValue('--task-progress')).toBe('33');
  });

  it('suit une case cochée, décochée, ajoutée, retirée', () => {
    const editor = open('A', details('D', true, tasks(task(false), task(false))), p('Fin'));
    expect(shown(editor)).toEqual(['0/2']);
    check(editor, 0);
    expect(shown(editor)).toEqual(['1/2']);
    check(editor, 1);
    expect(shown(editor)).toEqual(['2/2']);
    check(editor, 0, false);
    expect(shown(editor)).toEqual(['1/2']);
    // Une case de plus, puis toutes retirées.
    const at = taskAt(editor, 1);
    editor.commands.insertContentAt(at, task(false));
    expect(shown(editor)).toEqual(['1/3']);
    const list = taskAt(editor, 0) - 1;
    editor.view.dispatch(
      editor.state.tr.replaceWith(
        list,
        list + editor.state.doc.nodeAt(list)!.nodeSize,
        editor.schema.nodes.paragraph.create(),
      ),
    );
    expect(shown(editor)).toEqual([]);
    expect(editor.view.dom.querySelector('[data-type="details"]')?.hasAttribute('data-tasks')).toBe(
      false,
    );
  });

  it('bloc dépliant imbriqué : chacun son compte, celui du dessus compte tout', () => {
    const editor = open(
      'A',
      details('Dehors', true, tasks(task(true)), {
        type: 'blockquote',
        content: [details('Dedans', false, tasks(task(false), task(true)))],
      }),
    );
    expect(shown(editor)).toEqual(['2/3', '1/2']);
    check(editor, 1);
    expect(shown(editor)).toEqual(['3/3', '2/2']);
  });

  const click = (editor: Editor) =>
    editor.view.dom.querySelector<HTMLElement>('[data-type="details"] > button')!.click();
  /** Laisse passer le `setTimeout` de Tiptap qui ouvre un bloc créé ouvert. */
  const timers = () => new Promise((resolve) => setTimeout(resolve, 5));

  it('lecture seule : ouvrir ou fermer le bloc garde le compte courant (avant : celui de la création)', async () => {
    // Sans transaction (document en attente d'un autre appareil, page que l'IA écrit, gel),
    // rien ne repasse par la mise à jour de la vue : le bouton redessinait le compte de sa création.
    const editor = open('A', details('D', false, tasks(task(false), task(false))), p('Fin'));
    editor.setEditable(false, false);
    await timers();
    check(editor, 0);
    expect(shown(editor)).toEqual(['1/2']);
    click(editor);
    expect(shown(editor)).toEqual(['1/2']);
    click(editor);
    expect(shown(editor)).toEqual(['1/2']);
    // Modifiable : la transaction du clic repasse par la vue, le compte reste juste aussi.
    const live = open('A', details('D', false, tasks(task(false), task(false))), p('Fin'));
    await timers();
    check(live, 0);
    click(live);
    expect(shown(live)).toEqual(['1/2']);
  });

  it('bloc créé ouvert, case cochée avant que Tiptap ne l’ouvre (son `setTimeout`) : le compte reste juste', async () => {
    const editor = open('A', details('D', true, tasks(task(false), task(false))), p('Fin'));
    check(editor, 0);
    expect(shown(editor)).toEqual(['1/2']);
    await timers();
    expect(shown(editor)).toEqual(['1/2']);
    // De même pour une case ajoutée entre-temps, en lecture seule.
    const frozen = open('A', details('D', true, tasks(task(true))), p('Fin'));
    frozen.setEditable(false, false);
    frozen.view.dispatch(
      frozen.state.tr.insert(taskAt(frozen, 0), frozen.schema.nodeFromJSON(task(false))),
    );
    await timers();
    expect(shown(frozen)).toEqual(['1/2']);
  });

  it('nombres dans la langue de l’interface', () => {
    const big = { done: 1000, total: 2500 };
    expect(taskText(big)).toMatch(/^1\s000\/2\s500$/);
    expect(taskLabel(big, t)).toMatch(/^Tâches terminées : 1\s000 sur 2\s500 \(40 %\)$/);
    useLanguageStore.setState({ language: 'en' });
    expect(taskText(big)).toBe('1,000/2,500');
    expect(taskLabel(big, t)).toBe('Tasks done: 1,000 of 2,500 (40%)');
  });

  it('1 200 cases : compte à séparateur, place gardée selon le texte affiché, et les deux suivent la langue', () => {
    const many = Array.from({ length: 1200 }, (_, i) => task(i < 1000, p()));
    const editor = open('A', details('D', false, tasks(...many)), p('Fin'));
    const host = editor.view.dom.querySelector<HTMLElement>('[data-type="details"]')!;
    const chars = () => Number(host.style.getPropertyValue('--task-chars'));
    // « 1 000/1 200 » : onze caractères affichés, deux de plus que les chiffres et la barre.
    expect(shown(editor)[0]).toMatch(/^1\s000\/1\s200$/);
    expect(chars()).toBe(11);
    expect(chars()).toBe(shown(editor)[0]!.length);
    // Sans séparateur, la place se réduit avec le texte.
    for (let i = 0; i < 2; i++) check(editor, i, false);
    expect(shown(editor)[0]).toMatch(/^998\/1\s200$/);
    expect(chars()).toBe(9);
    for (let i = 0; i < 2; i++) check(editor, i);
    // Changement de langue, sans transaction : le texte affiché change, pas seulement le libellé.
    useLanguageStore.setState({ language: 'en' });
    expect(shown(editor)).toEqual(['1,000/1,200']);
    expect(host.dataset.tasks).toBe('1,000/1,200');
    expect(editor.view.dom.querySelector('.task-progress')?.getAttribute('aria-label')).toBe(
      'Tasks done: 1,000 of 1,200 (83%)',
    );
  });

  it('changement de langue : le libellé et l’infobulle suivent, sans attendre une modification', () => {
    const editor = open(
      'A',
      details('D', true, tasks(task(true), task(false), task(false))),
      details('Sans case', true, p('Texte')),
    );
    const badge = () => editor.view.dom.querySelector<HTMLElement>('.task-progress');
    expect(badge()?.getAttribute('aria-label')).toBe('Tâches terminées : 1 sur 3 (33 %)');
    useLanguageStore.setState({ language: 'en' });
    expect(badge()?.getAttribute('aria-label')).toBe('Tasks done: 1 of 3 (33%)');
    expect(badge()?.title).toBe('Tasks done: 1 of 3 (33%)');
    expect(shown(editor)).toEqual(['1/3']);
    // Et le compte continue de suivre.
    check(editor, 1);
    expect(badge()?.getAttribute('aria-label')).toBe('Tasks done: 2 of 3 (66%)');
  });

  it('n’écrit rien dans le document', () => {
    const editor = open('A', details('D', true, tasks(task(true), task(false))), p('Fin'));
    const before = JSON.stringify(editor.getJSON());
    check(editor, 1);
    check(editor, 1, false);
    expect(JSON.stringify(editor.getJSON())).toBe(before);
    expect(editor.getText()).not.toContain('1/2');
  });
});

/** Le premier compte part juste après la création de l'éditeur (hors du rendu React). */
const settled = () => Promise.resolve();

describe('rappel dans l’en-tête de la page', () => {
  it('l’éditeur de la page publie son compte, le met à jour et le retire en se fermant', async () => {
    const editor = open('P1', tasks(task(true), task(false)), p('Fin'));
    // Pas pendant la création : TipTap crée l'éditeur pendant le rendu de son composant.
    expect(usePageTasks.getState().pages.has('P1')).toBe(false);
    await settled();
    expect(usePageTasks.getState().pages.get('P1')).toEqual({ done: 1, total: 2 });
    check(editor, 1);
    expect(usePageTasks.getState().pages.get('P1')).toEqual({ done: 2, total: 2 });
    // Une frappe sans effet sur les cases ne republie rien (même objet : aucun rendu de plus).
    const published = usePageTasks.getState().pages;
    editor.commands.insertContentAt(editor.state.doc.content.size - 1, 'x');
    expect(usePageTasks.getState().pages).toBe(published);
    editor.destroy();
    expect(usePageTasks.getState().pages.has('P1')).toBe(false);
  });

  it('une page sans case ne publie rien', async () => {
    open('P2', p('Texte'));
    await settled();
    expect(usePageTasks.getState().pages.has('P2')).toBe(false);
  });

  it('page rouverte : l’ancien éditeur, détruit après la création du nouveau, ne retire pas le compte', async () => {
    const old = open('P4', tasks(task(false), task(false)));
    await settled();
    const fresh = open('P4', tasks(task(true), task(false), task(false)));
    await settled();
    expect(usePageTasks.getState().pages.get('P4')).toEqual({ done: 1, total: 3 });
    // L'ancien ne publie plus, et sa fermeture ne touche pas au compte du nouveau.
    old.view.dispatch(old.state.tr.setNodeAttribute(1, 'checked', true));
    expect(usePageTasks.getState().pages.get('P4')).toEqual({ done: 1, total: 3 });
    old.destroy();
    expect(usePageTasks.getState().pages.get('P4')).toEqual({ done: 1, total: 3 });
    fresh.destroy();
    expect(usePageTasks.getState().pages.has('P4')).toBe(false);
  });

  it('affiche « 1/2 » pour sa page, suit une case cochée, rien pour une page sans case', async () => {
    const editor = open('P3', tasks(task(true), task(false)));
    await settled();
    const container = document.createElement('div');
    document.body.append(container);
    const root = createRoot(container);
    act(() => root.render(<PageTaskProgress pageId="P3" />));
    const badge = () => container.querySelector<HTMLElement>('.task-progress');
    expect(badge()?.textContent).toBe('1/2');
    expect(badge()?.getAttribute('aria-label')).toBe('Tâches terminées : 1 sur 2 (50 %)');
    act(() => check(editor, 1));
    expect(badge()?.textContent).toBe('2/2');
    // L'en-tête suit la langue de l'interface.
    act(() => useLanguageStore.setState({ language: 'en' }));
    expect(badge()?.getAttribute('aria-label')).toBe('Tasks done: 2 of 2 (100%)');
    act(() => root.render(<PageTaskProgress pageId="AUTRE" />));
    expect(badge()).toBeNull();
    act(() => root.unmount());
    container.remove();
  });

  it('en-tête : un grand compte s’écrit dans la langue de l’interface, et la suit', () => {
    usePageTasks.setState({ pages: new Map([['P5', { done: 1000, total: 1200 }]]) });
    const container = document.createElement('div');
    document.body.append(container);
    const root = createRoot(container);
    act(() => root.render(<PageTaskProgress pageId="P5" />));
    const badge = () => container.querySelector<HTMLElement>('.task-progress');
    expect(badge()?.textContent).toMatch(/^1\s000\/1\s200$/);
    expect(badge()?.getAttribute('aria-label')).toMatch(
      /^Tâches terminées : 1\s000 sur 1\s200 \(83 %\)$/,
    );
    act(() => useLanguageStore.setState({ language: 'en' }));
    expect(badge()?.textContent).toBe('1,000/1,200');
    expect(badge()?.getAttribute('aria-label')).toBe('Tasks done: 1,000 of 1,200 (83%)');
    act(() => root.unmount());
    container.remove();
    usePageTasks.setState({ pages: new Map() });
  });
});
