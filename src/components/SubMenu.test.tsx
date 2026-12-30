// Sous-menu d'un menu (« Déplacer vers… » du menu de la page) : Échap le ferme, puis ferme le menu,
// même quand il recouvre son élément et que le pointeur est resté dessus (fenêtre étroite,
// docs/UI.md § 4).
import { act, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Popover, useAnchor } from './Popover';
import { SubMenu } from './SubMenu';
import { MenuItem, MenuList } from './ui';

// React exige ce drapeau pour `act` hors d'une bibliothèque de test.
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root;

/** Bouton « … » et son menu, avec une entrée ordinaire et un sous-menu. */
function Menu() {
  const menu = useAnchor();
  return (
    <>
      <button id="more" onClick={menu.toggle}>
        …
      </button>
      <Popover anchor={menu.anchor} onClose={menu.close}>
        <MenuList label="Actions de la page" onClose={menu.close}>
          <MenuItem label="Copier le lien" onClick={menu.close} />
          <SubMenu label="Déplacer vers…">
            <MenuItem label="Espace perso" onClick={menu.close} />
          </SubMenu>
        </MenuList>
      </Popover>
    </>
  );
}

function mount(node: ReactNode) {
  root = createRoot(document.body.appendChild(document.createElement('div')));
  act(() => root.render(node));
}
/** Laisse passer une image et les tâches en attente (focus rendu un instant après la fermeture). */
const settle = () => act(() => new Promise<void>((done) => requestAnimationFrame(() => done())));
/** Laisse passer le délai du survol (180 ms dans `SubMenu`). */
const hoverDelay = async () => {
  act(() => void vi.advanceTimersByTime(400));
  await settle();
};
const more = () => document.getElementById('more') as HTMLElement;
const trigger = () => document.querySelector<HTMLElement>('.menu-item.has-submenu')!;
const menus = () => document.querySelectorAll('.popover').length;
const submenu = () => document.querySelector<HTMLElement>('.popover.submenu');

/** Là où le pointeur se pose, et ne bouge plus. */
const AT = { clientX: 250, clientY: 280 };
/**
 * Évènement de souris sur un élément. Astuce React : `onMouseEnter` ne s'attache pas à un
 * évènement `mouseenter` ; React le déduit de `mouseover` (entrée depuis nulle part) et de
 * `mouseout` (passage d'un élément à un autre, `relatedTarget`).
 */
function mouse(
  type: 'mouseover' | 'mouseout' | 'mousemove',
  target: Element,
  init: MouseEventInit = AT,
) {
  act(() => void target.dispatchEvent(new MouseEvent(type, { bubbles: true, ...init })));
}
async function escape() {
  const event = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true });
  act(() => void document.activeElement!.dispatchEvent(event));
  await settle();
}
/** Menu ouvert, puis sous-menu ouvert au survol : il recouvre son élément, sous le pointeur. */
async function openCovering() {
  mount(<Menu />);
  more().focus();
  act(() => more().click());
  await settle();
  mouse('mouseover', trigger());
  await hoverDelay();
  expect(submenu()).not.toBeNull();
  mouse('mouseout', trigger(), { ...AT, relatedTarget: submenu() });
  await hoverDelay();
  expect(submenu()).not.toBeNull();
}
/** Sous-menu disparu : le navigateur annonce le survol de l'élément retrouvé, pointeur immobile. */
async function hoverUncovered() {
  mouse('mouseover', trigger());
  mouse('mousemove', trigger());
  await hoverDelay();
}

beforeEach(() => {
  // Seuls les minuteurs du survol sont simulés : les images (`settle`) restent réelles.
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  document.body.replaceChildren();
});
afterEach(() => {
  act(() => root.unmount());
  vi.useRealTimers();
});

describe('sous-menu qui recouvre son élément (fenêtre étroite)', () => {
  it('Échap ferme le sous-menu, puis le menu, et le focus revient au bouton', async () => {
    await openCovering();

    await escape();
    expect(submenu()).toBeNull();
    expect(document.activeElement).toBe(trigger());
    // Le pointeur n'a pas bougé : ce survol-là ne rouvre rien.
    await hoverUncovered();
    expect(submenu()).toBeNull();
    expect(menus()).toBe(1);

    await escape();
    expect(menus()).toBe(0);
    expect(document.activeElement).toBe(more());
  });

  it('← le referme de même, sans qu’il se rouvre sous le pointeur', async () => {
    await openCovering();
    const entry = submenu()!.querySelector('button')!;
    entry.focus();
    act(
      () =>
        void entry.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true })),
    );
    await settle();
    await hoverUncovered();
    expect(submenu()).toBeNull();
    expect(document.activeElement).toBe(trigger());
  });

  it('refermé au clavier, il se rouvre dès que le pointeur bouge vraiment', async () => {
    await openCovering();
    await escape();
    await hoverUncovered();
    expect(submenu()).toBeNull();

    mouse('mousemove', trigger(), { clientX: AT.clientX + 3, clientY: AT.clientY });
    await hoverDelay();
    expect(submenu()).not.toBeNull();
  });

  it('→ le rouvre au clavier, pointeur toujours immobile', async () => {
    await openCovering();
    await escape();
    await hoverUncovered();
    act(
      () =>
        void trigger().dispatchEvent(
          new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }),
        ),
    );
    await settle();
    expect(submenu()).not.toBeNull();
    expect(submenu()!.contains(document.activeElement)).toBe(true);
  });
});
