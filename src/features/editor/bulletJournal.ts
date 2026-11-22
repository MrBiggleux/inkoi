import { mergeAttributes, Node, type Editor } from '@tiptap/core';
import {
  BULLET_KINDS,
  bulletSign,
  clicked,
  markSign,
  readBullet,
  withKind,
  withMark,
  withState,
  type Bullet,
  type BulletKind,
  type BulletMark,
  type BulletState,
} from '@/features/journal/bullets';
import { t } from '@/i18n';

/**
 * Bullet journal (#113) : une liste d'entrées à puces signifiantes (`bulletLog` > `bulletEntry`).
 * Chaque entrée garde sa sorte, son état et son signe de marge dans ses attributs ; le signe est
 * un bouton (un clic fait ou défait une tâche). Tout se fait au clavier : raccourcis nommés de
 * `lib/shortcuts.ts` (sorte, état, signe), Entrée pour une nouvelle entrée, Tab pour imbriquer.
 */

declare module '@tiptap/core' {
  interface Commands<ReturnType> {
    bulletJournal: {
      /** Entrée de cette sorte : la ligne devient une entrée, ou l'entrée change de sorte. */
      setBulletKind: (kind: BulletKind) => ReturnType;
      /** État de l'entrée courante (le même une seconde fois la rouvre). */
      setBulletState: (state: BulletState) => ReturnType;
      /** Signe de marge de l'entrée courante (le même une seconde fois le retire). */
      toggleBulletMark: (mark: BulletMark) => ReturnType;
    };
  }
}

/** Libellé lisible d'une entrée, pour les lecteurs d'écran. */
function signLabel(bullet: Bullet): string {
  const parts = [t(`editor.bullet.kinds.${bullet.kind}`)];
  if (bullet.state !== 'open') parts.push(t(`editor.bullet.states.${bullet.state}`));
  if (bullet.mark !== 'none') parts.push(t(`editor.bullet.marks.${bullet.mark}`));
  return parts.join(', ');
}

/**
 * Attributs changés de l'entrée sous le curseur ; sans entrée, `null`. Astuce : dans une commande
 * TipTap, on passe par les `commands` reçues (la même transaction), jamais par
 * `editor.commands`, qui en ouvrirait une seconde (« mismatched transaction »).
 */
function changed(editor: Editor, change: (bullet: Bullet) => Bullet): Bullet | null {
  if (!editor.isActive('bulletEntry')) return null;
  return change(readBullet(editor.getAttributes('bulletEntry')));
}

export const BulletLog = Node.create({
  name: 'bulletLog',
  group: 'block list',
  content: 'bulletEntry+',
  parseHTML: () => [{ tag: 'ul[data-type="bullet-log"]', priority: 60 }],
  renderHTML: ({ HTMLAttributes }) => [
    'ul',
    mergeAttributes(HTMLAttributes, { 'data-type': 'bullet-log', class: 'bullet-log' }),
    0,
  ],
});

export const BulletEntry = Node.create({
  name: 'bulletEntry',
  content: 'paragraph block*',
  defining: true,

  addAttributes() {
    return {
      kind: {
        default: 'task',
        parseHTML: (el) => el.getAttribute('data-kind') ?? 'task',
        renderHTML: (attrs) => ({ 'data-kind': attrs.kind }),
      },
      state: {
        default: 'open',
        parseHTML: (el) => el.getAttribute('data-state') ?? 'open',
        renderHTML: (attrs) => ({ 'data-state': attrs.state }),
      },
      mark: {
        default: 'none',
        parseHTML: (el) => el.getAttribute('data-mark') ?? 'none',
        renderHTML: (attrs) => ({ 'data-mark': attrs.mark }),
      },
    };
  },

  parseHTML: () => [{ tag: 'li[data-type="bullet-entry"]', priority: 60 }],
  renderHTML: ({ HTMLAttributes }) => [
    'li',
    mergeAttributes(HTMLAttributes, { 'data-type': 'bullet-entry' }),
    0,
  ],

  addCommands() {
    return {
      setBulletKind:
        (kind) =>
        ({ editor, commands, chain }) => {
          const next = changed(editor, (b) => withKind(b, kind));
          if (next) return commands.updateAttributes('bulletEntry', next);
          return chain()
            .toggleList('bulletLog', 'bulletEntry')
            .updateAttributes('bulletEntry', { kind, state: 'open', mark: 'none' })
            .run();
        },
      setBulletState:
        (state) =>
        ({ editor, commands }) => {
          const next = changed(editor, (b) => withState(b, state));
          return next ? commands.updateAttributes('bulletEntry', next) : false;
        },
      toggleBulletMark:
        (mark) =>
        ({ editor, commands }) => {
          const next = changed(editor, (b) => withMark(b, mark));
          return next ? commands.updateAttributes('bulletEntry', next) : false;
        },
    };
  },

  addKeyboardShortcuts() {
    const kind = (k: BulletKind) => () => this.editor.commands.setBulletKind(k);
    const state = (s: BulletState) => () => this.editor.commands.setBulletState(s);
    const mark = (m: BulletMark) => () => this.editor.commands.toggleBulletMark(m);
    return {
      // Nouvelle entrée de la même sorte, ouverte et sans signe de marge.
      Enter: () => this.editor.commands.splitListItem(this.name, { state: 'open', mark: 'none' }),
      Tab: () => this.editor.commands.sinkListItem(this.name),
      'Shift-Tab': () => this.editor.commands.liftListItem(this.name),
      // Raccourcis nommés `bulletTask`… (`lib/shortcuts.ts`), affichés dans la liste et l'aide.
      'Mod-Shift-1': kind('task'),
      'Mod-Shift-2': kind('event'),
      'Mod-Shift-3': kind('note'),
      'Mod-Enter': state('done'),
      'Mod-Shift-.': state('migrated'),
      'Mod-Shift-,': state('scheduled'),
      'Mod-Shift-x': state('cancelled'),
      'Mod-Shift-p': mark('priority'),
      'Mod-Shift-o': mark('inspiration'),
    };
  },

  addNodeView() {
    return ({ node, getPos, editor }) => {
      const li = document.createElement('li');
      li.dataset.type = 'bullet-entry';
      const margin = document.createElement('span');
      margin.className = 'bullet-mark';
      margin.contentEditable = 'false';
      margin.setAttribute('aria-hidden', 'true');
      const sign = document.createElement('button');
      sign.type = 'button';
      sign.className = 'bullet-sign';
      sign.contentEditable = 'false';
      const body = document.createElement('div');
      body.className = 'bullet-body';
      li.append(margin, sign, body);

      let current = node;
      const paint = () => {
        const bullet = readBullet(current.attrs);
        li.dataset.kind = bullet.kind;
        li.dataset.state = bullet.state;
        li.dataset.mark = bullet.mark;
        sign.textContent = bulletSign(bullet);
        margin.textContent = markSign(bullet.mark);
        sign.setAttribute('aria-label', signLabel(bullet));
        sign.disabled = !editor.isEditable;
      };
      paint();
      // Un clic (ou Entrée sur le bouton) fait ou défait une tâche.
      sign.addEventListener('mousedown', (e) => e.preventDefault());
      sign.addEventListener('click', () => {
        const pos = typeof getPos === 'function' ? getPos() : undefined;
        if (pos === undefined || !editor.isEditable) return;
        const next = clicked(readBullet(current.attrs));
        editor.view.dispatch(
          editor.state.tr.setNodeMarkup(pos, undefined, { ...current.attrs, ...next }),
        );
      });

      return {
        dom: li,
        contentDOM: body,
        update: (updated) => {
          if (updated.type !== current.type) return false;
          current = updated;
          paint();
          return true;
        },
        ignoreMutation: (mutation) => mutation.target === sign || mutation.target === margin,
      };
    };
  },
});

/** Sortes proposées dans le menu « / » (une entrée par sorte). */
export const BULLET_SLASH_KINDS: readonly BulletKind[] = BULLET_KINDS;

export const bulletJournalExtensions = [BulletLog, BulletEntry];
