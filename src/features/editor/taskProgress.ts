import { Extension } from '@tiptap/core';
import type { Node as PMNode } from '@tiptap/pm/model';
import { Plugin, PluginKey } from '@tiptap/pm/state';
import { create } from 'zustand';
import { currentLocale, t } from '@/i18n';
import { isBulletTask, isNamedBullet, type JsonNode } from '@/lib/tasks';
import { useLanguageStore } from '@/store/language';

/**
 * Avancement des tâches : combien de cases d'un bloc sont cochées, à tous les niveaux. Affiché sur
 * le titre d'un bloc dépliant (`showTaskProgress`, appelé par sa vue) et dans l'en-tête de la page
 * (`PageTaskProgress`, `TaskProgressBadge.tsx`). C'est un affichage : rien n'est écrit dans le
 * document, un autre appareil et les exports n'en voient rien.
 */

export interface TaskCount {
  done: number;
  total: number;
}

const NONE: TaskCount = Object.freeze({ done: 0, total: 0 });

/**
 * Comptes déjà faits, par nœud. Un nœud de ProseMirror ne change jamais et une modification ne
 * recrée que la lignée du bloc touché : le reste de la page garde ses nœuds, donc ses comptes. Une
 * frappe ne recompte ainsi que les blocs qui la contiennent.
 */
const counts = new WeakMap<PMNode, TaskCount>();

/**
 * Puce de tâche du journal qui compte : faite ou à faire (`isBulletTask`) et nommée, selon la règle
 * de l'index des tâches (`isNamedBullet`, `src/lib/tasks.ts`), pas une seconde règle écrite ici. Le
 * compteur n'affiche ainsi jamais une tâche que la vue Tâches ne voit pas. L'index lit du JSON :
 * seule la ligne propre de la puce (son premier paragraphe) est convertie.
 */
function countedBullet(node: PMNode): boolean {
  const entry = { type: node.type.name, attrs: node.attrs };
  if (!isBulletTask(entry)) return false;
  for (let i = 0; i < node.childCount; i++) {
    const line = node.child(i);
    if (line.type.name === 'paragraph')
      return isNamedBullet({ ...entry, content: [line.toJSON() as JsonNode] });
  }
  return false;
}

/**
 * Cases de `node` et de tout ce qu'il contient : cases à cocher, et puces de tâche du journal
 * faites ou à faire (`isBulletTask` : ni migrées, ni planifiées, ni abandonnées) qui sont nommées,
 * par la règle de l'index des tâches (`isNamedBullet` : un titre, ou une date sur la ligne).
 */
export function countTasks(node: PMNode): TaskCount {
  // Une ligne de texte ou un bloc sans contenu n'a pas de case.
  if (node.isLeaf || node.inlineContent) return NONE;
  const known = counts.get(node);
  if (known) return known;
  let done = 0;
  let total = 0;
  const name = node.type.name;
  if (name === 'taskItem') {
    total = 1;
    if (node.attrs.checked === true) done = 1;
  } else if (countedBullet(node)) {
    total = 1;
    if (node.attrs.state === 'done') done = 1;
  }
  node.forEach((child) => {
    const inner = countTasks(child);
    done += inner.done;
    total += inner.total;
  });
  const count = total ? { done, total } : NONE;
  counts.set(node, count);
  return count;
}

/** Part faite, de 0 à 100 ; 100 seulement quand tout est fait. */
export const taskPercent = ({ done, total }: TaskCount): number =>
  done >= total ? 100 : Math.floor((done * 100) / total);

const formats = new Map<string, Intl.NumberFormat>();
function formatCount(value: number, locale: string): string {
  let format = formats.get(locale);
  if (!format) formats.set(locale, (format = new Intl.NumberFormat(locale)));
  return format.format(value);
}

/** « 10/39 », les nombres écrits dans la langue de l'interface (« 1 000 » en français). */
export const taskText = ({ done, total }: TaskCount, locale = currentLocale()) =>
  `${formatCount(done, locale)}/${formatCount(total, locale)}`;

export const taskLabel = (count: TaskCount, translate: typeof t) =>
  translate('editor.blocks.taskProgress', { ...count, percent: taskPercent(count) });

const SLOT = 'task-progress-slot';

/**
 * Dernier nœud de chaque bloc dépliant, par son bouton. Tiptap redessine le bouton avec le nœud de
 * la **création** de la vue quand le bloc s'ouvre ou se ferme sans transaction (clic en lecture
 * seule, ouverture différée d'un bloc créé ouvert) : ce nœud-là ne dit plus rien du contenu.
 */
const latest = new WeakMap<HTMLElement, PMNode>();

/** Le bloc dépliant de ce bouton vient d'être créé ou mis à jour : voici son nœud. */
export function setToggleNode(toggle: HTMLElement, node: PMNode) {
  latest.set(toggle, node);
}

/** Nœud courant du bloc dépliant de ce bouton ; `given` tant que sa vue ne l'a pas déclaré. */
export const toggleNode = (toggle: HTMLElement, given: PMNode): PMNode =>
  latest.get(toggle) ?? given;

/** Ce qui est dessiné sur chaque bloc : compte et langue, pour ne redessiner que s'ils changent. */
const drawn = new WeakMap<HTMLElement, string>();

/**
 * Pose, met à jour ou retire le compteur d'un bloc dépliant, à côté de son bouton (`toggle`).
 * `given` : le nœud reçu avec le bouton, qui ne sert que si la vue n'a pas encore déclaré le sien.
 *
 * Le compteur est remplacé en entier, jamais modifié : ProseMirror ignore ce qui change
 * directement sous le bloc, alors qu'il relirait le bloc pour un texte modifié plus bas.
 */
export function showTaskProgress(toggle: HTMLElement, given?: PMNode) {
  const host = toggle.parentElement;
  const node = latest.get(toggle) ?? given;
  if (!host || !node) return;
  const count = countTasks(node);
  const locale = currentLocale();
  const key = count.total ? `${count.done}/${count.total}|${locale}` : '';
  const slot = [...host.children].find((child) => child.classList.contains(SLOT));
  if ((drawn.get(host) ?? '') === key && !slot === !key) return;
  drawn.set(host, key);
  slot?.remove();
  if (!key) {
    delete host.dataset.tasks;
    host.style.removeProperty('--task-chars');
    return;
  }
  const text = taskText(count, locale);
  host.dataset.tasks = text;
  // Place gardée à droite du titre : la longueur du texte affiché.
  host.style.setProperty('--task-chars', String(text.length));
  const next = document.createElement('span');
  next.className = SLOT;
  next.setAttribute('contenteditable', 'false');
  const badge = document.createElement('span');
  badge.className = 'task-progress';
  badge.setAttribute('role', 'img');
  const name = taskLabel(count, t);
  badge.setAttribute('aria-label', name);
  badge.title = name;
  badge.style.setProperty('--task-progress', String(taskPercent(count)));
  badge.textContent = text;
  next.append(badge);
  toggle.after(next);
}

// Changement de langue : l'éditeur n'est pas recréé et aucune transaction ne part, les compteurs
// affichés se réécrivent donc ici (nombres, libellé, infobulle). L'en-tête, en React, suit seul.
useLanguageStore.subscribe((state, previous) => {
  if (state.language === previous.language || typeof document === 'undefined') return;
  document
    .querySelectorAll<HTMLElement>('[data-type="details"][data-tasks] > button')
    .forEach((toggle) => showTaskProgress(toggle));
});

/** Comptes des pages dont l'éditeur est ouvert et qui ont au moins une case. */
export const usePageTasks = create<{ pages: ReadonlyMap<string, TaskCount> }>(() => ({
  pages: new Map(),
}));

function publish(pageId: string, count: TaskCount | null) {
  const { pages } = usePageTasks.getState();
  const known = pages.get(pageId);
  // Rien de neuf : pas de nouvel état, donc aucun rendu de l'en-tête à chaque frappe.
  if (count?.total ? known?.done === count.done && known.total === count.total : !known) return;
  const next = new Map(pages);
  if (count?.total) next.set(pageId, count);
  else next.delete(pageId);
  usePageTasks.setState({ pages: next });
}

/** Éditeur qui renseigne l'en-tête de chaque page : le dernier ouvert. */
const feeds = new Map<string, object>();

/**
 * Publie le compte des cases de la page pour son en-tête. Ajoutée par l'éditeur de la page
 * seulement : le contenu d'une fiche ou un bloc cité n'ont pas d'en-tête à renseigner.
 *
 * Une page rouverte crée son nouvel éditeur avant que l'ancien ne soit détruit : seul le dernier
 * ouvert publie, et un éditeur qui se ferme ne retire que son propre compte.
 */
export const TaskProgressFeed = Extension.create<{ pageId: string }>({
  name: 'taskProgressFeed',
  addOptions: () => ({ pageId: '' }),
  addProseMirrorPlugins() {
    const { pageId } = this.options;
    return [
      new Plugin({
        key: new PluginKey('taskProgressFeed'),
        // Vue du greffon : créée avec l'éditeur, prévenue de chaque état, détruite avec lui.
        view: (view) => {
          const feed = {};
          feeds.set(pageId, feed);
          const send = () => {
            if (feeds.get(pageId) === feed) publish(pageId, countTasks(view.state.doc));
          };
          // Astuce React : TipTap crée l'éditeur pendant le rendu de son composant, et un état
          // partagé ne se modifie pas pendant un rendu (l'en-tête, abonné, serait mis à jour au
          // milieu de celui de l'éditeur). Le premier compte part donc juste après.
          queueMicrotask(send);
          return {
            update: (_, previous) => {
              if (view.state.doc !== previous.doc) send();
            },
            destroy: () => {
              if (feeds.get(pageId) !== feed) return;
              feeds.delete(pageId);
              publish(pageId, null);
            },
          };
        },
      }),
    ];
  },
});
