// Repères du focus du kit : d'où vient une ouverture, et où le poser quand il n'a nulle part où
// revenir.
import { beforeEach, describe, expect, it } from 'vitest';
import { focusLost, focusOrigin, focusResting, restFocus } from './focus';

const add = <K extends keyof HTMLElementTagNameMap>(tag: K, parent: Element = document.body) =>
  parent.appendChild(document.createElement(tag));
const press = (target: Element) =>
  target.dispatchEvent(new Event('pointerdown', { bubbles: true }));

beforeEach(() => {
  document.body.replaceChildren();
  // Une touche efface le bouton retenu par un essai précédent.
  document.dispatchEvent(new KeyboardEvent('keydown', { key: 'a' }));
});

describe('focusOrigin', () => {
  it('l’élément qui a le focus', () => {
    const field = add('input');
    field.focus();
    press(add('button'));
    expect(focusOrigin()).toBe(field);
  });

  it('sans focus : le bouton pressé à l’instant, même à travers son icône', () => {
    const button = add('button');
    press(add('span', button));
    expect(document.activeElement).toBe(document.body);
    expect(focusOrigin()).toBe(button);
  });

  it('un clic ailleurs que sur un bouton, ou une touche, efface ce repère', () => {
    const button = add('button');
    press(button);
    press(add('div'));
    expect(focusOrigin()).toBeNull();
    press(button);
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }));
    expect(focusOrigin()).toBeNull();
  });

  it('un bouton disparu depuis (entrée d’un menu refermé) n’est pas rendu', () => {
    const button = add('button');
    press(button);
    button.remove();
    expect(focusOrigin()).toBeNull();
  });
});

describe('focusLost, restFocus', () => {
  it('perdu : sur <body>, ou dans ce qui va disparaître', () => {
    expect(focusLost()).toBe(true);
    const leaving = add('div');
    add('input', leaving).focus();
    expect(focusLost()).toBe(false);
    expect(focusLost(leaving)).toBe(true);
  });

  it('un conteneur reçoit le focus sans entrer dans l’ordre de Tab, et le rend sans trace', () => {
    const container = add('div');
    restFocus(container);
    expect(document.activeElement).toBe(container);
    expect(container.tabIndex).toBe(-1);
    expect(focusResting()).toBe(true);
    add('button').focus();
    expect(container.hasAttribute('tabindex')).toBe(false);
    expect(focusResting()).toBe(false);
  });
});
