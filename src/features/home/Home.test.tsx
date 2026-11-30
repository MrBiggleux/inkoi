// Accueil : taille des widgets au clavier (Maj + flèches) et au pointeur (aperçu, Échap, geste
// interrompu), écritures regroupées, sélecteur de widgets.
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { backend } from '@/lib/backend';
import { SIZE_SAVE_DELAY, useHome } from '@/store/home';
import Home from './Home';

// Contenus des widgets remplacés : seuls le cadre, la grille et le sélecteur sont essayés ici.
vi.mock('./widgets', () => {
  const stub = () => null;
  return {
    JiraWidget: stub,
    OnThisDayWidget: stub,
    PinnedWidget: stub,
    QuoteWidget: stub,
    RecentsWidget: stub,
    TasksWidget: stub,
    TodayWidget: stub,
  };
});
vi.mock('@/features/writing/WritingWidget', () => ({ WritingWidget: () => null }));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let host: HTMLElement;
let root: Root;
let gridWidth = 1100;
const restore: (() => void)[] = [];
/** Pointeurs capturés par une poignée (`setPointerCapture`, simulé). */
const captured = new Set<number>();

/** Grille de `gridWidth` px (1 100 : quatre colonnes de 250 px au moins, sans gouttière sous jsdom). */
function fakeLayout() {
  const width = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'clientWidth');
  Object.defineProperty(HTMLElement.prototype, 'clientWidth', {
    configurable: true,
    get(this: HTMLElement) {
      return this.classList.contains('home-grid') ? gridWidth : 0;
    },
  });
  const proto = HTMLElement.prototype as unknown as Record<string, unknown>;
  const kept = ['setPointerCapture', 'hasPointerCapture', 'releasePointerCapture'].map(
    (name) => [name, proto[name]] as const,
  );
  captured.clear();
  proto.setPointerCapture = (id: number) => captured.add(id);
  proto.hasPointerCapture = (id: number) => captured.has(id);
  proto.releasePointerCapture = (id: number) => captured.delete(id);
  restore.push(() => {
    if (width) Object.defineProperty(HTMLElement.prototype, 'clientWidth', width);
    for (const [name, value] of kept) proto[name] = value;
  });
}

const grip = (name: string) =>
  host.querySelector<HTMLElement>(`.widget-handle[aria-label="Déplacer « ${name} »"]`)!;
const corner = (type: string) => host.querySelector<HTMLElement>(`.widget-${type} .widget-resize`)!;
const frame = (type: string) => host.querySelector<HTMLElement>(`.widget-${type}`)!;
const badge = () => document.querySelector('.widget-size');
const live = () => host.querySelector('.home-live')!.textContent;
const key = (el: Element, k: string, shiftKey = true) =>
  act(() => {
    el.dispatchEvent(new KeyboardEvent('keydown', { key: k, shiftKey, bubbles: true }));
  });
/** Évènement de pointeur (jsdom n'a pas `PointerEvent`) : souris, bouton gauche, pointeur 1. */
function pointer(
  el: Element,
  type: string,
  x: number,
  y: number,
  { button = 0, buttons = 1, pointerId = 1 } = {},
) {
  const event = new MouseEvent(type, { bubbles: true, button, buttons, clientX: x, clientY: y });
  Object.defineProperty(event, 'pointerId', { value: pointerId });
  Object.defineProperty(event, 'pointerType', { value: 'mouse' });
  act(() => {
    el.dispatchEvent(event);
  });
}
/**
 * Colonnes de 275 px et rangées de 130 px (sans gouttière ni rectangle sous jsdom) : un geste
 * de 500 × 520 px vise deux colonnes et quatre rangées.
 */
const drag = (el: Element, options?: Parameters<typeof pointer>[4]) => {
  pointer(el, 'pointerdown', 0, 0, options);
  pointer(el, 'pointermove', 500, 520, options);
};

let writes: ReturnType<typeof vi.spyOn>;

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  gridWidth = 1100;
  fakeLayout();
  writes = vi.spyOn(backend, 'setSetting').mockResolvedValue(undefined as never);
  useHome.setState({
    loaded: true,
    editing: true,
    widgets: ['today', 'quote', 'tasks'],
    sizes: {},
  });
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
  await act(async () => root.render(<Home />));
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
  document.body.innerHTML = '';
  for (const undo of restore.splice(0)) undo();
  // Une rafale d'écritures ouverte se referme avant le test suivant.
  vi.advanceTimersByTime(SIZE_SAVE_DELAY * 3);
  writes.mockRestore();
  vi.useRealTimers();
});

describe('taille au clavier : Maj + flèches sur la poignée de déplacement', () => {
  it('change la taille d’un pas, l’annonce, et l’écrit une fois après la dernière touche', async () => {
    expect(frame('today').style.getPropertyValue('--span-h')).toBe('4');
    const handle = grip('Citation du jour');
    expect(handle.getAttribute('aria-keyshortcuts')).toContain('Shift+ArrowRight');
    await key(handle, 'ArrowRight');
    await key(handle, 'ArrowDown');
    expect(useHome.getState().sizes).toEqual({ quote: { w: 2, h: 3 } });
    expect(frame('quote').style.getPropertyValue('--span-w')).toBe('2');
    expect(frame('quote').style.getPropertyValue('--span-h')).toBe('3');
    expect(live()).toBe('« Citation du jour » : 2 colonnes sur 3 rangées.');
    for (let i = 0; i < 4; i++) {
      await key(handle, 'ArrowDown');
      await key(handle, 'ArrowUp');
    }
    // Dix flèches : la première écrite aussitôt, le reste une seule fois après le délai.
    expect(writes).toHaveBeenCalledTimes(1);
    act(() => vi.advanceTimersByTime(SIZE_SAVE_DELAY));
    expect(writes).toHaveBeenCalledTimes(2);
    expect(writes.mock.calls[1][1]).toMatchObject({ sizes: { quote: { w: 2, h: 3 } } });
  });

  it('une flèche sans effet n’annonce rien ; sans Maj, rien ne change', async () => {
    const handle = grip('Citation du jour');
    await key(handle, 'ArrowUp'); // déjà à la hauteur minimale
    await key(handle, 'ArrowLeft'); // déjà à une colonne
    expect(live()).toBe('');
    await key(handle, 'ArrowRight', false);
    expect(useHome.getState().sizes).toEqual({});
  });

  it('quitter le mode Personnaliser écrit aussitôt la taille en attente', async () => {
    await key(grip('Citation du jour'), 'ArrowRight');
    await key(grip('Citation du jour'), 'ArrowDown');
    expect(writes).toHaveBeenCalledTimes(1);
    await act(async () => useHome.getState().setEditing(false));
    expect(writes).toHaveBeenCalledTimes(2);
    expect(writes.mock.calls[1][1]).toMatchObject({ sizes: { quote: { w: 2, h: 3 } } });
  });

  it('la largeur suit les colonnes à l’écran, sans perdre celle qui est enregistrée', async () => {
    act(() => root.unmount());
    gridWidth = 600; // deux colonnes
    useHome.setState({ editing: true, sizes: { quote: { w: 4, h: 2 } } });
    root = createRoot(host);
    await act(async () => root.render(<Home />));
    expect(frame('quote').style.getPropertyValue('--span-w')).toBe('2');
    await key(grip('Citation du jour'), 'ArrowDown');
    expect(useHome.getState().sizes).toEqual({ quote: { w: 4, h: 3 } });
  });
});

describe('taille affichée et écran étroit', () => {
  it('une taille enregistrée hors bornes est bornée à l’affichage, pas réécrite', async () => {
    await act(async () => useHome.setState({ sizes: { quote: { w: 99, h: 99 } } }));
    expect(frame('quote').style.getPropertyValue('--span-w')).toBe('4');
    expect(frame('quote').style.getPropertyValue('--span-h')).toBe('6');
    expect(frame('quote').dataset.h).toBe('6');
    expect(useHome.getState().sizes).toEqual({ quote: { w: 99, h: 99 } });
  });

  it('sous 640 px, Maj + flèches ne change rien et le dit', async () => {
    const matchMedia = window.matchMedia;
    window.matchMedia = ((query: string) => ({
      matches: query === '(max-width: 640px)',
    })) as unknown as typeof window.matchMedia;
    try {
      await key(grip('Citation du jour'), 'ArrowDown');
      expect(useHome.getState().sizes).toEqual({});
      expect(live()).toBe(
        'Sur un écran étroit, la taille des widgets ne change pas : elle vaut pour les écrans larges.',
      );
      expect(writes).not.toHaveBeenCalled();
    } finally {
      window.matchMedia = matchMedia;
    }
  });

  it('en mode Personnaliser, le contenu des widgets est inerte (la poignée ne couvre rien)', async () => {
    expect(frame('quote').querySelector('.widget-body')!.hasAttribute('inert')).toBe(true);
    await act(async () => useHome.getState().setEditing(false));
    expect(frame('quote').querySelector('.widget-body')!.hasAttribute('inert')).toBe(false);
  });
});

describe('taille au pointeur : poignée du coin', () => {
  it('aperçu pendant le geste, Échap annule (pour lui seul), lâcher écrit', () => {
    const handle = corner('tasks');
    expect(handle.getAttribute('role')).toBe('presentation');
    expect(handle.tabIndex).toBe(-1);
    drag(handle);
    expect(frame('tasks').style.getPropertyValue('--span-w')).toBe('2');
    expect(badge()!.textContent).toBe('2 colonnes sur 4 rangées');
    // Échap : pris avant tout autre usage (rien ne le reçoit ensuite, défaut empêché).
    const other = vi.fn();
    document.body.addEventListener('keydown', other);
    const escape = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true });
    act(() => {
      document.body.dispatchEvent(escape);
    });
    expect(escape.defaultPrevented).toBe(true);
    expect(other).not.toHaveBeenCalled();
    expect(badge()).toBeNull();
    expect(frame('tasks').style.getPropertyValue('--span-w')).toBe('1');
    expect(useHome.getState().sizes).toEqual({});
    expect(live()).toBe('Taille de « Aujourd’hui » inchangée.');
    // Après le geste, Échap reprend son cours.
    act(() => {
      document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    });
    expect(other).toHaveBeenCalledTimes(1);
    // Le même geste, lâché : la taille est écrite.
    drag(handle);
    pointer(handle, 'pointerup', 500, 520);
    expect(useHome.getState().sizes).toEqual({ tasks: { w: 2, h: 4 } });
    expect(badge()).toBeNull();
    // Un geste fait une écriture, aussitôt.
    expect(writes).toHaveBeenCalledTimes(1);
    expect(captured.size).toBe(0);
  });

  it('ignore le clic droit, et un autre pointeur que celui du geste', () => {
    const handle = corner('tasks');
    pointer(handle, 'pointerdown', 0, 0, { button: 2 });
    expect(badge()).toBeNull();
    drag(handle);
    pointer(handle, 'pointerup', 500, 520, { pointerId: 2 });
    expect(badge()).not.toBeNull();
    // Un second doigt sur une autre poignée ne remplace pas le geste en cours.
    pointer(corner('quote'), 'pointerdown', 0, 0, { pointerId: 2 });
    pointer(corner('quote'), 'pointermove', 900, 900, { pointerId: 2 });
    expect(frame('quote').style.getPropertyValue('--span-w')).toBe('1');
    pointer(handle, 'pointerup', 500, 520);
    expect(useHome.getState().sizes).toEqual({ tasks: { w: 2, h: 4 } });
  });

  it('pointercancel et capture perdue annulent', () => {
    const handle = corner('tasks');
    drag(handle);
    pointer(handle, 'pointercancel', 500, 520);
    expect(badge()).toBeNull();
    drag(handle);
    pointer(handle, 'lostpointercapture', 500, 520);
    expect(badge()).toBeNull();
    expect(useHome.getState().sizes).toEqual({});
  });

  it('un mouvement sans bouton (relâché hors de la fenêtre) termine le geste', () => {
    const handle = corner('tasks');
    drag(handle);
    pointer(handle, 'pointermove', 500, 520, { buttons: 0 });
    expect(badge()).toBeNull();
    expect(useHome.getState().sizes).toEqual({ tasks: { w: 2, h: 4 } });
  });

  it('mode Personnaliser quitté pendant le geste : plus d’aperçu, un nouveau geste repart', async () => {
    drag(corner('tasks'));
    await act(async () => useHome.getState().setEditing(false));
    expect(badge()).toBeNull();
    expect(frame('tasks').style.getPropertyValue('--span-w')).toBe('1');
    expect(host.querySelector('.home-grid')!.classList.contains('resizing')).toBe(false);
    expect(useHome.getState().sizes).toEqual({});
    await act(async () => useHome.getState().setEditing(true));
    expect(badge()).toBeNull();
    const handle = corner('quote');
    drag(handle);
    pointer(handle, 'pointerup', 500, 520);
    expect(useHome.getState().sizes).toEqual({ quote: { w: 2, h: 4 } });
  });

  it('widget retiré pendant le geste : plus d’aperçu ni d’étiquette', async () => {
    drag(corner('tasks'));
    await act(async () => useHome.getState().setWidgets(['today', 'quote']));
    expect(badge()).toBeNull();
    expect(host.querySelector('.home-grid')!.classList.contains('resizing')).toBe(false);
  });

  it('la poignée n’existe qu’en mode Personnaliser', async () => {
    await act(async () => useHome.setState({ editing: false }));
    expect(host.querySelector('.widget-resize')).toBeNull();
  });
});

describe('sélecteur de widgets', () => {
  it('reste sur la surface de contenu : aligné à droite de la tuile quand la place manque', async () => {
    // Surface de 1 000 px ; tuile « Ajouter » de 900 à 1 000 px : 360 px n'y tiennent pas à droite.
    act(() => root.unmount());
    const main = document.createElement('main');
    main.className = 'main';
    document.body.append(main);
    main.append(host);
    // Le démontage de l'accueil a quitté le mode Personnaliser.
    useHome.setState({ editing: true });
    root = createRoot(host);
    await act(async () => root.render(<Home />));
    const rect = (left: number, right: number) =>
      ({ left, right, top: 0, bottom: 100, width: right - left, height: 100 }) as DOMRect;
    main.getBoundingClientRect = () => rect(0, 1000);
    const add = host.querySelector<HTMLButtonElement>('.widget-add')!;
    add.getBoundingClientRect = () => rect(900, 1000);
    await act(async () => add.click());
    const menu = document.querySelector<HTMLElement>('.home-add-menu')!;
    // `bottom-end` : bord droit du menu sur celui de la tuile (le menu, sans taille sous jsdom,
    // part de 1 000 px) ; `bottom-start` l'aurait fait partir de 900.
    expect(parseFloat(menu.style.left)).toBeGreaterThan(900);
  });

  it('groupes nommés (role="group"), icône, nom et précision ; un clic ajoute le widget', async () => {
    const add = host.querySelector<HTMLButtonElement>('.widget-add')!;
    await act(async () => add.click());
    const menu = document.querySelector('.home-add-menu [role=menu]')!;
    const groups = [...menu.children];
    expect(groups.map((g) => g.getAttribute('role'))).toEqual(['group', 'group', 'group']);
    expect(groups.map((g) => g.getAttribute('aria-label'))).toEqual([
      'Journal',
      'Travail',
      'Pages',
    ]);
    expect(
      groups.every((g) => g.querySelector('.panel-heading')!.getAttribute('aria-hidden')),
    ).toBe(true);
    const items = [...menu.querySelectorAll<HTMLButtonElement>('[role=menuitem]')];
    expect(items.map((b) => b.querySelector('strong')!.textContent)).toEqual([
      'Il y a un an',
      'Écriture du jour',
      'Mes tickets Jira',
      'Récents',
      'Épinglés',
    ]);
    expect(items.every((b) => b.querySelector('.panel-action-icon svg, .connector-mark'))).toBe(
      true,
    );
    // Le premier choix a le focus (menu au clavier).
    expect(document.activeElement).toBe(items[0]);
    await act(async () => items[3].click());
    expect(useHome.getState().widgets).toEqual(['today', 'quote', 'tasks', 'recents']);
  });
});
