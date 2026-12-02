// Icône d'un encadré : tout emoji (sélecteur des pages, imports de Notion et de Craft), une icône
// image, ou une valeur inconnue qui retombe sur l'icône par défaut sans être effacée ; et le menu
// de l'icône, qui reprend le sélecteur des pages.
import { Editor, type JSONContent } from '@tiptap/core';
import { EditorContent } from '@tiptap/react';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { docToMarkdown } from '@/features/export/markdown';
import { calloutIcon, DEFAULT_CALLOUT_EMOJI } from './callouts';
import { documentExtensions } from './extensions';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const PNG = 'data:image/png;base64,iVBORw0KGgo=';
const NOTION = 'https://s3.us-west-2.amazonaws.com/public.notion-static.com/icone.png';
const callout = (emoji: unknown, text = 'À retenir'): JSONContent => ({
  type: 'callout',
  attrs: { emoji, color: 'blue' },
  content: [{ type: 'paragraph', content: [{ type: 'text', text }] }],
});
const doc = (...content: JSONContent[]): JSONContent => ({ type: 'doc', content });

describe('icône d’un encadré', () => {
  it('reconnaît tout emoji, dont ceux des pages importées', () => {
    // Relevés dans une base réelle (imports de Notion du 1er décembre 2026), puis des emojis
    // composés : drapeau, touche, teinte de peau, famille.
    for (const emoji of ['👇', '📌', '💡', '🗓️', '📚', '✂️', 'ℹ️', '🇫🇷', '1️⃣', '👍🏽', '👨‍👩‍👧'])
      expect(calloutIcon(emoji)).toEqual({ kind: 'text', text: emoji });
  });

  it('reconnaît une icône image, comme celle d’une page', () => {
    expect(calloutIcon(PNG)).toEqual({ kind: 'image', src: PNG });
    expect(calloutIcon(NOTION)).toEqual({ kind: 'image', src: NOTION });
  });

  it('garde un court texte qui n’est pas un emoji, comme avant', () => {
    for (const text of ['✓', '!', '→', 'abc', '💡 ', 'Note:', 'A:', 'TODO:'])
      expect(calloutIcon(text)).toEqual({ kind: 'text', text });
  });

  it('distingue « sans icône » d’une valeur inconnue', () => {
    expect(calloutIcon('')).toEqual({ kind: 'none' });
    const long = 'x'.repeat(40);
    for (const value of [
      null,
      undefined,
      42,
      'http://a.fr/i.png',
      'javascript:x',
      'file:///x.png',
      'blob:x',
      'data:text/plain,x',
      long,
    ])
      expect(calloutIcon(value)).toEqual({ kind: 'unknown' });
  });

  it('à l’export : un emoji en tête, jamais une adresse, l’icône par défaut si inconnue', () => {
    const md = (emoji: unknown) =>
      docToMarkdown('T', doc(callout(emoji)))
        .trim()
        .split('\n')
        .pop();
    expect(md('👇')).toBe('> 👇 À retenir');
    expect(md(PNG)).toBe('> À retenir');
    expect(md(NOTION)).toBe('> À retenir');
    expect(md('✓')).toBe('> ✓ À retenir');
    expect(md('http://a.fr/i.png')).toBe(`> ${DEFAULT_CALLOUT_EMOJI} À retenir`);
  });
});

describe('encadré dans l’éditeur', () => {
  let host: HTMLDivElement;
  let editor: Editor;
  let unmount: () => void;

  async function mount(content: JSONContent) {
    editor = new Editor({ extensions: documentExtensions('page'), content });
    const root = createRoot(host);
    unmount = () => {
      act(() => root.unmount());
      editor.destroy();
    };
    await act(async () => {
      root.render(<EditorContent editor={editor} />);
    });
  }
  const buttons = () => [...host.querySelectorAll<HTMLButtonElement>('.callout-emoji')];
  const emojis = () => {
    const found: unknown[] = [];
    editor.state.doc.descendants((node) => {
      if (node.type.name === 'callout') found.push(node.attrs.emoji);
    });
    return found;
  };
  const click = (el: Element) => act(() => (el as HTMLElement).click());
  const until = async <T,>(find: () => T | null | undefined): Promise<T> => {
    for (let i = 0; i < 100; i++) {
      const found = find();
      if (found) return found;
      await act(async () => new Promise((r) => setTimeout(r, 10)));
    }
    throw new Error('introuvable');
  };

  beforeEach(() => {
    host = document.createElement('div');
    document.body.appendChild(host);
  });
  afterEach(() => {
    unmount();
    host.remove();
    document.querySelectorAll('.popover').forEach((p) => p.remove());
  });

  it('montre un emoji, une image, ou l’icône par défaut sans toucher à la valeur', async () => {
    await mount(
      doc(callout('👇'), callout(PNG), callout('http://a.fr/i.png'), callout(''), callout('✓')),
    );
    const [emoji, image, unknown, none] = buttons();
    expect(emoji.textContent).toBe('👇');
    expect(image.querySelector('img')?.getAttribute('src')).toBe(PNG);
    expect(image.textContent).toBe('');
    expect(unknown.textContent).toBe(DEFAULT_CALLOUT_EMOJI);
    expect(none.className).toContain('empty');
    // Rien n'est réécrit à l'affichage.
    expect(buttons()[4].textContent).toBe('✓');
    expect(emojis()).toEqual(['👇', PNG, 'http://a.fr/i.png', '', '✓']);
    // Une image qui ne se charge pas : l'icône par défaut, la valeur gardée.
    act(() => {
      image.querySelector('img')!.dispatchEvent(new Event('error'));
    });
    expect(buttons()[1].textContent).toBe(DEFAULT_CALLOUT_EMOJI);
    expect(emojis()[1]).toBe(PNG);
  });

  it('« Toutes les icônes » ouvre le sélecteur des pages, et son choix s’applique', async () => {
    await mount(doc(callout('👇')));
    await click(buttons()[0]);
    const menu = await until(() => document.querySelector('.callout-picker'));
    // Les icônes proposées d'emblée et « Sans icône » restent.
    expect(menu.querySelectorAll('.callout-emojis button').length).toBeGreaterThan(8);
    expect(menu.querySelector('.callout-no-icon')).toBeTruthy();
    await click(menu.querySelector('.callout-more')!);
    const picker = await until(() => document.querySelector('.callout-picker .icon-picker'));
    // Le focus va au champ de recherche du sélecteur.
    expect(document.activeElement?.getAttribute('type')).toBe('search');
    const cell = await until(() =>
      picker.querySelector<HTMLButtonElement>('.icon-cells.scroll .icon-cell'),
    );
    const chosen = cell.textContent;
    await click(cell);
    expect(emojis()).toEqual([chosen]);
    expect(document.querySelector('.callout-picker')).toBeNull();
  });

  it('« Retour » revient aux réglages ; « Sans icône » du sélecteur retire l’icône', async () => {
    await mount(doc(callout('👇')));
    await click(buttons()[0]);
    await click(await until(() => document.querySelector('.callout-more')));
    await click(await until(() => document.querySelector('.callout-back')));
    expect(document.querySelector('.callout-picker .icon-picker')).toBeNull();
    expect(document.querySelector('.callout-presets')).toBeTruthy();
    await click(document.querySelector('.callout-more')!);
    const remove = await until(() =>
      [...document.querySelectorAll<HTMLButtonElement>('.icon-picker-tabs .btn')].find(
        (b) => b.textContent === 'Sans icône',
      ),
    );
    await click(remove);
    expect(emojis()).toEqual(['']);
  });

  it('icône image : « Toutes les icônes » donne le focus au sélecteur, jamais à <body>', async () => {
    await mount(doc(callout(PNG)));
    await click(buttons()[0]);
    await click(await until(() => document.querySelector('.callout-more')));
    const picker = await until(() => document.querySelector('.callout-picker .icon-picker'));
    await act(async () => new Promise<void>((r) => requestAnimationFrame(() => r())));
    expect(document.activeElement).not.toBe(document.body);
    expect(picker.contains(document.activeElement)).toBe(true);
    // L'onglet affiché (les icônes personnelles), pas le premier onglet du sélecteur.
    expect(document.activeElement?.getAttribute('role')).toBe('tab');
    expect(document.activeElement?.getAttribute('aria-selected')).toBe('true');
  });
});
