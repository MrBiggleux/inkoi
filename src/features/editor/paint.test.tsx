// Couleurs libres et dégradés du contenu (paint.ts) : ce qui s'enregistre, ce qui est refusé, ce que
// voit un appareil resté sur une version d'avant, et un seul « Annuler » par réglage.
import { Editor, type JSONContent } from '@tiptap/core';
import Highlight from '@tiptap/extension-highlight';
import { Color } from '@tiptap/extension-text-style';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { yUndoPluginKey } from '@tiptap/y-tiptap';
import * as Y from 'yjs';
import { cascade, parseRules } from '@/test/cssCascade';
import { recentColors } from '@/features/theme/recentColors';
import { setBlockBackground } from './blockFormat';
import { documentExtensions } from './extensions';
import { contentColor, setTextPaint, textPaintOf } from './paint';
import { PaintRow } from './PaintPicker';
import { collaborationExtensions } from './sharedContent';
import { undoGroup } from './undoGroup';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const editors: Editor[] = [];
afterEach(() => {
  editors.splice(0).forEach((e) => e.destroy());
  localStorage.clear();
});
const track = (editor: Editor) => {
  editors.push(editor);
  return editor;
};
const open = (content: string | JSONContent = '<p>Un texte à colorer</p>') =>
  track(new Editor({ extensions: documentExtensions('page'), content }));
const handlers = { onProblem: vi.fn(), onRefused: vi.fn() };
const shared = (ydoc: Y.Doc, old = false) =>
  track(
    new Editor({
      extensions: [
        ...documentExtensions('page', true).map((extension) =>
          // Version d'avant : ni dégradé, ni fond validé.
          !old
            ? extension
            : extension.name === 'color'
              ? Color
              : extension.name === 'highlight'
                ? Highlight.configure({ multicolor: true })
                : extension,
        ),
        ...collaborationExtensions(ydoc, handlers),
      ],
    }),
  );
const marksAt = (editor: Editor) => editor.getJSON().content?.[0].content?.[0].marks;

describe('marques et attributs', () => {
  it('un dégradé de texte se pose, se relit du HTML et se retire', () => {
    const e = open();
    e.commands.setTextSelection({ from: 1, to: 9 });
    setTextPaint(e, 'text', 'sunset');
    expect(marksAt(e)).toEqual([
      { type: 'textStyle', attrs: { color: '#df4f12', gradient: 'sunset' } },
    ]);
    expect(textPaintOf(e, 'text')).toBe('sunset');
    const copy = open(e.getHTML());
    expect(copy.getJSON()).toEqual(e.getJSON());
    // Une couleur unie remplace le dégradé, par la même fonction comme par la commande de TipTap.
    e.commands.setColor('#123456');
    expect(textPaintOf(e, 'text')).toBe('#123456');
    setTextPaint(e, 'text', null);
    expect(marksAt(e)).toBeUndefined();
  });

  it('le surlignage et le fond d’un bloc aussi', () => {
    const e = open();
    e.commands.selectAll();
    setTextPaint(e, 'highlight', '45 #0055ff #ff00aa');
    setBlockBackground(e, 'rainbow');
    expect(textPaintOf(e, 'highlight')).toBe('45 #0055ff #ff00aa');
    expect(open(e.getHTML()).getJSON()).toEqual(e.getJSON());
    setBlockBackground(e, '#ff00aa');
    expect(open(e.getHTML()).getJSON().content?.[0].attrs?.background).toBe('#ff00aa');
    e.commands.setHighlight({ color: '#ffee00' });
    expect(textPaintOf(e, 'highlight')).toBe('#ffee00');
  });

  it('sans sélection : tout le texte du bloc, ou la saisie qui suit', () => {
    const e = open();
    e.commands.setTextSelection(4);
    setTextPaint(e, 'text', 'lagoon', { empty: 'caret' });
    expect(marksAt(e)).toBeUndefined();
    setTextPaint(e, 'text', 'lagoon');
    expect(e.getJSON().content?.[0].content).toHaveLength(1);
    expect(marksAt(e)?.[0].attrs?.gradient).toBe('lagoon');
    expect(e.state.selection.empty).toBe(true);
  });

  it('une valeur invalide est ignorée, le texte reste', () => {
    const evil = '45 #0055ff #ff00aa; background: url(https://exemple.org)';
    const e = open(
      `<p data-bg="${evil}"><span data-gradient="${evil}" style="color: #123456">un</span>` +
        `<mark data-gradient="x" data-color="url(x)">deux</mark></p>`,
    );
    expect(e.getText()).toBe('undeux');
    expect(e.getHTML()).not.toContain('url(');
    expect(e.getJSON().content?.[0].attrs?.background).toBeNull();
    expect(marksAt(e)?.[0].attrs).toEqual({ color: '#123456', gradient: null });
    // Reçue d'ailleurs (synchronisation, import) : gardée telle quelle, jamais écrite dans le style.
    const json = open({
      type: 'doc',
      content: [
        {
          type: 'paragraph',
          attrs: { background: evil },
          content: [
            {
              type: 'text',
              text: 'texte',
              marks: [{ type: 'textStyle', attrs: { color: 'url(x)', gradient: evil } }],
            },
          ],
        },
      ],
    });
    expect(json.getHTML()).toBe('<p><span>texte</span></p>');
  });

  it.each([
    'oklch(0.62 0.21 29)',
    'hsl(10 80% 50%)',
    'hsla(10, 80%, 50%, 0.5)',
    'hwb(10 20% 30%)',
    'lab(52% 40 59)',
    'lch(52% 72 50 / 80%)',
    'oklab(0.6 0.1 0.1)',
    'color(display-p3 0.9 0.2 0.1)',
    'red',
  ])('une couleur CSS enregistrée ou collée reste affichée : %s', (color) => {
    const mark = { type: 'textStyle', attrs: { color } };
    const e = open({
      type: 'doc',
      content: [{ type: 'paragraph', content: [{ type: 'text', text: 'a', marks: [mark] }] }],
    });
    // jsdom réécrit certaines fonctions (`hsl()` en `rgb()`), sans les écarter.
    expect(e.getHTML()).toMatch(/style="color: [a-z]+[(;"]/);
    expect(marksAt(open(`<p><span style="color: ${color}">a</span></p>`))?.[0].attrs?.color).toBe(
      color,
    );
    expect(contentColor(color)).toBe(color);
  });

  it.each([
    'url(https://exemple.org)',
    'var(--bg)',
    'color(var(--x) 0 0 0)',
    'image-set(x)',
    'oklch(0.6 0.2 29); background: red',
    'oklch(0.6 0.2 29) }',
    'hsl(10 80% 50%',
    'red blue',
    '',
    'transparent',
    'inherit',
    'currentcolor',
    'CurrentColor',
    'initial',
    'unset',
    'revert',
  ])('jamais une couleur : %j', (value) => expect(contentColor(value)).toBeNull());

  it.each(['transparent', 'rgba(0, 0, 0, 0)', '#0000', 'hsl(0 0% 0% / 0)', 'inherit'])(
    'un texte collé avec « color: %s » reste visible',
    (color) => {
      const e = open(`<p><span style="color: ${color}">a</span></p>`);
      expect(e.getText()).toBe('a');
      expect(e.getHTML()).toBe('<p><span>a</span></p>');
    },
  );

  it('rien d’illisible n’est enregistré', () => {
    const e = open();
    e.commands.selectAll();
    setTextPaint(e, 'text', 'url(x)');
    setTextPaint(e, 'highlight', '45 #0055ff');
    setBlockBackground(e, 'inconnu');
    setBlockBackground(e, 'linear-gradient(red, blue)');
    expect(marksAt(e)).toBeUndefined();
    expect(e.getJSON().content?.[0].attrs?.background).toBeNull();
    setBlockBackground(e, 'green');
    expect(e.getJSON().content?.[0].attrs?.background).toBe('green');
  });

  it('un dégradé collé sans couleur prend sa première', () => {
    const e = open('<p><span data-gradient="sunset" style="">a</span></p>');
    expect(marksAt(e)?.[0].attrs).toEqual({ color: '#df4f12', gradient: 'sunset' });
  });

  it('le Markdown garde le dégradé, comme la couleur', () => {
    const e = open();
    e.commands.setContent('<span data-gradient="sunset" style="color: #df4f12">un</span>', {
      contentType: 'markdown',
    });
    expect(marksAt(e)?.[0].attrs).toEqual({ color: '#df4f12', gradient: 'sunset' });
  });

  it('« Effacer la mise en forme » retire couleur libre et dégradés', () => {
    const e = open();
    e.commands.selectAll();
    setTextPaint(e, 'text', 'sunset');
    setTextPaint(e, 'highlight', 'candy');
    e.commands.clearFormatting();
    expect(marksAt(e)).toBeUndefined();
  });

  it('un emoji garde ses couleurs dans un texte en dégradé, et lui seul', () => {
    const e = open('<p>Cap 12 🌅 👩‍💻 ©</p>');
    const emojis = () =>
      [...e.view.dom.querySelectorAll('.gradient-emoji')].map((x) => x.textContent);
    expect(emojis()).toEqual([]);
    e.commands.selectAll();
    setTextPaint(e, 'text', 'sunset');
    expect(emojis()).toEqual(['🌅', '👩‍💻']);
    e.commands.insertContentAt(1, 'Le ');
    expect(emojis()).toEqual(['🌅', '👩‍💻']);
  });
});

describe('un appareil resté sur une version d’avant', () => {
  it('ouvre la page en écriture, garde le texte et la première couleur', () => {
    const ydoc = new Y.Doc();
    const now = shared(ydoc);
    now.commands.setContent('<p>Un texte</p>');
    now.commands.selectAll();
    setTextPaint(now, 'text', 'sunset');
    setBlockBackground(now, 'rainbow');
    const old = shared(ydoc, true);
    expect(handlers.onProblem).not.toHaveBeenCalled();
    expect(marksAt(old)).toEqual([{ type: 'textStyle', attrs: { color: '#df4f12' } }]);
    // Ouvrir la page n'y change rien ; y écrire garde la couleur unie et le fond.
    expect(marksAt(now)?.[0].attrs?.gradient).toBe('sunset');
    old.commands.insertContentAt(9, ' complété');
    expect(now.getText()).toBe('Un texte complété');
    expect(marksAt(now)?.[0].attrs).toEqual({ color: '#df4f12', gradient: null });
    expect(now.getJSON().content?.[0].attrs?.background).toBe('rainbow');
  });
});

describe('un seul « Annuler » par réglage', () => {
  it.each([
    ['document (Yjs)', () => shared(new Y.Doc())],
    ['ligne de base (ProseMirror)', () => open('')],
  ])('%s', (_, create) => {
    vi.useFakeTimers();
    const e = create();
    // Yjs lit l'heure réelle, que l'essai n'avance pas : chaque modification vaut un pas d'office.
    const undo = yUndoPluginKey.getState(e.state) as
      { undoManager: { captureTimeout: number } } | undefined;
    if (undo) undo.undoManager.captureTimeout = 0;
    e.commands.setContent('<p>Un texte</p>');
    e.commands.selectAll();
    vi.advanceTimersByTime(2000);
    setTextPaint(e, 'text', '#111111');
    vi.advanceTimersByTime(2000);
    const group = undoGroup(e);
    for (const color of ['#222222', '#333333', 'sunset', '45 #0055ff #ff00aa']) {
      setTextPaint(e, 'text', color, { live: group });
      setBlockBackground(e, color, group);
      vi.advanceTimersByTime(700);
    }
    // La frappe qui suit est un pas à elle, même sans fermer le réglage.
    e.commands.insertContentAt(9, ' !');
    expect(e.getText()).toBe('Un texte !');
    e.commands.undo();
    expect(e.getText()).toBe('Un texte');
    expect(textPaintOf(e, 'text')).toBe('45 #0055ff #ff00aa');
    e.commands.undo();
    expect(textPaintOf(e, 'text')).toBe('#111111');
    expect(e.getJSON().content?.[0].attrs?.background).toBeNull();
    expect(undo?.undoManager.captureTimeout ?? 0).toBe(0);
    vi.useRealTimers();
  });

  it.each([
    ['document (Yjs)', () => shared(new Y.Doc())],
    ['ligne de base (ProseMirror)', () => open('')],
  ])('deux sélections réglées à la suite : un « Annuler » chacune (%s)', (_, create) => {
    const e = create();
    const undo = yUndoPluginKey.getState(e.state) as
      { undoManager: { captureTimeout: number } } | undefined;
    if (undo) undo.undoManager.captureTimeout = 0;
    e.commands.setContent('<p>Un</p><p>Deux</p>');
    const group = undoGroup(e);
    const colors = () =>
      e
        .getJSON()
        .content?.slice(0, 2)
        .map((p) => p.content?.[0].marks?.[0].attrs?.color ?? null);
    // Le sélecteur reste ouvert : le même groupe sert, comme dans l'onglet Format.
    e.commands.setTextSelection(2);
    for (const color of ['#111111', '#222222']) setTextPaint(e, 'text', color, { live: group });
    e.commands.setTextSelection(6);
    for (const color of ['#333333', '#444444']) setTextPaint(e, 'text', color, { live: group });
    expect(colors()).toEqual(['#222222', '#444444']);
    e.commands.undo();
    expect(colors()).toEqual(['#222222', null]);
    e.commands.undo();
    expect(colors()).toEqual([null, null]);
  });
});

describe('contraste élevé', () => {
  const rules = parseRules(readFileSync(path.resolve(__dirname, 'editor.css'), 'utf8'), [
    '(background-clip: text) or (-webkit-background-clip: text)',
  ]);
  const root = document.documentElement;
  afterEach(() => {
    delete root.dataset.palette;
    delete root.dataset.forced;
  });

  it.each([
    ['palette', 'contraste-sombre'],
    ['forced', 'on'],
  ])('%s : couleurs libres et dégradés s’effacent', (key, value) => {
    const e = open(
      '<p data-bg="rainbow"><span data-gradient="sunset" style="color: #df4f12">un</span>' +
        '<span style="color: #ff00aa">deux</span><span style="color: #cf5548">trois</span></p>',
    );
    e.view.dom.classList.add('prose');
    document.body.append(e.view.dom);
    const [gradient, free, named] = e.view.dom.querySelectorAll('span');
    const block = e.view.dom.querySelector('p')!;
    expect(cascade(rules, gradient, 'color')).toContain('transparent');
    expect(cascade(rules, block, 'background')).toBe('var(--paint)');
    // Avec une décoration aussi : un seul fond, jamais deux superposés.
    for (const decoration of ['focus', 'block']) {
      block.dataset.decoration = decoration;
      expect(cascade(rules, block, 'background'), decoration).toBe('var(--paint)');
    }
    delete block.dataset.decoration;
    root.dataset[key] = value;
    expect(cascade(rules, gradient, 'color')).toContain('inherit');
    expect(cascade(rules, gradient, 'background')).toBe('');
    expect(cascade(rules, free, 'color')).toContain('inherit');
    expect(cascade(rules, block, 'background')).toBe('none');
    // Les couleurs par défaut de la palette restent, comme avant.
    expect(cascade(rules, named, 'color')).toBe('');
  });
});

describe('sélecteur', () => {
  const mount = (editor: Editor, target: 'text' | 'background') => {
    const host = document.createElement('div');
    document.body.append(host);
    const root = createRoot(host);
    act(() => root.render(<PaintRow editor={editor} target={target} value={null} />));
    const button = (name: string) =>
      [...host.querySelectorAll('button')].find((b) => b.getAttribute('aria-label') === name)!;
    return { host, button, close: () => act(() => root.unmount()) };
  };

  it('couleur libre : code saisi, posée sur la sélection et retenue ; Échap rend le focus', () => {
    const e = open();
    e.commands.selectAll();
    const { host, button, close } = mount(e, 'text');
    const toggle = button('Couleur du texte : couleur personnalisée');
    act(() => toggle.click());
    const field = host.querySelector<HTMLInputElement>('.cp-text')!;
    act(() => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(
        field,
        '#ff00aa',
      );
      field.dispatchEvent(new Event('input', { bubbles: true }));
    });
    act(() => {
      field.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    });
    expect(textPaintOf(e, 'text')).toBe('#ff00aa');
    act(() => {
      field.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    });
    expect(host.querySelector('.color-picker')).toBeNull();
    expect(document.activeElement).toBe(toggle);
    expect(recentColors('color')).toEqual(['#ff00aa']);
    close();
  });

  it('dégradé nommé sur le fond d’un bloc', () => {
    const e = open();
    const { button, close } = mount(e, 'background');
    act(() => button('Fond : dégradé').click());
    act(() => button('Dégradé Lagon').click());
    expect(e.getJSON().content?.[0].attrs?.background).toBe('lagoon');
    close();
    expect(recentColors('gradient')).toEqual([]);
  });
});
