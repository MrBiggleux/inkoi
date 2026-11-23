import { ArrowDown, ArrowUp, Check, Plus, Trash2 } from 'lucide-react';
import { useEffect, useRef, useState, type FormEvent, type KeyboardEvent } from 'react';
import { askConfirm } from '@/bestiaire/confirm';
import { Modal } from '@/bestiaire/Modal';
import { Select, type SelectItem } from '@/bestiaire/Select';
import { TAG_COLORS } from '@/features/database/model';
import { useLocale, useT } from '@/i18n';
import { useShortcut } from '@/lib/hooks';
import type { Space } from '@/lib/types';
import { spaceName, useSpaces } from '@/store/spaces';
import { toast } from '@/store/toasts';
import { useWorkspace } from '@/store/workspace';
import { useSpacePageCounts } from './counts';
import { closeSpaceDialog, openSpaceDialog, useSpaceDialog } from './dialogs';
import { SpaceDot } from './SpaceSwitcher';
import './spaces.css';

const NO_COLOR = '';

/** Teintes proposées : celles des étiquettes, thémées (jamais une couleur en dur). */
function useColorOptions(): SelectItem<string>[] {
  const t = useT();
  return [
    { value: NO_COLOR, label: t('spaces.colorNone'), icon: <SpaceDot color={null} /> },
    ...TAG_COLORS.map((color) => ({
      value: color,
      label: t(`database.colors.${color}`),
      icon: <SpaceDot color={color} />,
    })),
  ];
}

/**
 * Fenêtres des espaces (E1.4), montées une fois dans l'application : changer d'espace (raccourci
 * nommé, palette), en créer un, les gérer. Le raccourci ouvre le choix même panneau Pages fermé.
 */
export function SpaceDialogs() {
  const dialog = useSpaceDialog((s) => s.dialog);
  useShortcut('switchSpace', () => openSpaceDialog('switch'));
  return (
    <>
      <SwitchDialog open={dialog === 'switch'} />
      {/* Astuce React : changer la `key` remonte le composant, donc vide le formulaire à chaque
          ouverture, sans effet qui remet l'état à zéro. */}
      <CreateDialog key={dialog === 'create' ? 'open' : 'closed'} open={dialog === 'create'} />
      <ManageDialog open={dialog === 'manage'} />
    </>
  );
}

/** Choix de l'espace affiché : ↑ / ↓ pour parcourir, Entrée pour choisir. */
function SwitchDialog({ open }: { open: boolean }) {
  const t = useT();
  const spaces = useSpaces((s) => s.spaces);
  const current = useSpaces((s) => s.current);
  const counts = useSpacePageCounts();
  const list = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (open) list.current?.querySelector<HTMLButtonElement>('[aria-checked="true"]')?.focus();
  }, [open]);
  const move = (e: KeyboardEvent) => {
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
    e.preventDefault();
    const items = [...(list.current?.querySelectorAll<HTMLButtonElement>('button') ?? [])];
    const at = items.indexOf(document.activeElement as HTMLButtonElement);
    const next = (at + (e.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length;
    items[next]?.focus();
  };
  const choose = (space: Space) => {
    useSpaces.getState().select(space.id);
    closeSpaceDialog();
    toast(t('spaces.switched', { name: spaceName(space) }));
  };
  return (
    <Modal
      open={open}
      onClose={closeSpaceDialog}
      title={t('spaces.title')}
      width={380}
      closeLabel={t('common.close')}
    >
      <div
        ref={list}
        className="modal-body space-list"
        role="radiogroup"
        aria-label={t('spaces.current')}
        onKeyDown={move}
      >
        {spaces.map((space) => (
          <button
            key={space.id}
            type="button"
            role="radio"
            aria-checked={space.id === current}
            className="space-choice"
            onClick={() => choose(space)}
          >
            <SpaceDot color={space.color} />
            {space.icon && <span aria-hidden>{space.icon}</span>}
            <span className="space-name">{spaceName(space)}</span>
            <small>{t('spaces.pages', { count: counts.get(space.id) ?? 0 })}</small>
            {space.id === current && <Check size={15} aria-hidden />}
          </button>
        ))}
      </div>
      <div className="modal-body space-list-foot">
        <button type="button" className="btn ghost" onClick={() => openSpaceDialog('create')}>
          <Plus size={15} aria-hidden /> {t('spaces.newSpace')}
        </button>
        <button type="button" className="btn ghost" onClick={() => openSpaceDialog('manage')}>
          {t('spaces.manage')}
        </button>
      </div>
    </Modal>
  );
}

/** Nouvel espace : un nom, une teinte facultative ; il devient l'espace affiché. */
function CreateDialog({ open }: { open: boolean }) {
  const t = useT();
  const colors = useColorOptions();
  const [name, setName] = useState('');
  const [color, setColor] = useState(NO_COLOR);
  const [busy, setBusy] = useState(false);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!name.trim() || busy) return;
    setBusy(true);
    const space = await useSpaces.getState().create(name.trim(), color || null);
    setBusy(false);
    if (!space) return;
    // Ouverte depuis le menu d'une page : la page (et sa branche) rejoint le nouvel espace.
    const { movePageId } = useSpaceDialog.getState();
    if (movePageId) await useWorkspace.getState().moveToSpace(movePageId, space.id);
    useSpaces.getState().select(space.id);
    closeSpaceDialog();
    toast(
      movePageId
        ? t('spaces.movedTo', { name: spaceName(space) })
        : t('spaces.created', { name: spaceName(space) }),
      'success',
    );
  };
  return (
    <Modal
      open={open}
      onClose={closeSpaceDialog}
      title={t('spaces.newSpace')}
      width={400}
      closeLabel={t('common.close')}
      footer={
        <>
          <button type="button" className="btn ghost" onClick={closeSpaceDialog}>
            {t('common.kit.cancel')}
          </button>
          <button
            type="submit"
            form="space-create"
            className="btn primary"
            disabled={!name.trim() || busy}
          >
            {t('spaces.create')}
          </button>
        </>
      }
    >
      <form id="space-create" className="modal-body" onSubmit={(e) => void submit(e)}>
        <p className="space-intro">{t('spaces.newSpaceHint')}</p>
        <label className="field">
          <span>{t('spaces.name')}</span>
          <input
            // Astuce React : `autoFocus` place le curseur à l'ouverture, sans effet ni ref.
            autoFocus
            value={name}
            maxLength={80}
            placeholder={t('spaces.namePlaceholder')}
            onChange={(e) => setName(e.target.value)}
          />
        </label>
        <div className="field">
          <span id="space-create-color">{t('spaces.color')}</span>
          <Select
            value={color}
            options={colors}
            onChange={setColor}
            aria-label={t('spaces.color')}
          />
        </div>
      </form>
    </Modal>
  );
}

/** Gestion : renommer, colorer, réordonner, supprimer un espace vide (jamais le dernier). */
function ManageDialog({ open }: { open: boolean }) {
  const t = useT();
  const spaces = useSpaces((s) => s.spaces);
  return (
    <Modal
      open={open}
      onClose={closeSpaceDialog}
      title={t('spaces.title')}
      width={560}
      closeLabel={t('common.close')}
      footer={
        <button type="button" className="btn ghost" onClick={() => openSpaceDialog('create')}>
          <Plus size={15} aria-hidden /> {t('spaces.newSpace')}
        </button>
      }
    >
      {/* Tableau : colonnes de même largeur pour chaque espace (nom, pages, teinte, ordre). */}
      <div className="modal-body">
        <table className="space-table">
          <thead>
            <tr>
              <th scope="col">{t('spaces.columns.name')}</th>
              <th scope="col" className="num">
                {t('spaces.columns.pages')}
              </th>
              <th scope="col">{t('spaces.color')}</th>
              <th scope="col">{t('spaces.columns.order')}</th>
              <th scope="col">
                <span className="sr-only">{t('spaces.columns.actions')}</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {spaces.map((space, index) => (
              <ManageRow
                key={space.id}
                space={space}
                first={index === 0}
                last={index === spaces.length - 1}
                alone={spaces.length < 2}
              />
            ))}
          </tbody>
        </table>
      </div>
    </Modal>
  );
}

function ManageRow({
  space,
  first,
  last,
  alone,
}: {
  space: Space;
  first: boolean;
  last: boolean;
  alone: boolean;
}) {
  const t = useT();
  const locale = useLocale();
  const colors = useColorOptions();
  const pages = useSpacePageCounts().get(space.id) ?? 0;
  const name = spaceName(space);
  const [draft, setDraft] = useState(name);
  // Renommé ailleurs (autre fenêtre, synchronisation) : le champ suit. Astuce React : ajuster
  // l'état pendant le rendu, en gardant la valeur précédente, plutôt que dans un effet.
  const [shownName, setShownName] = useState(name);
  if (shownName !== name) {
    setShownName(name);
    setDraft(name);
  }
  const rename = () => {
    const value = draft.trim();
    if (value && value !== name) void useSpaces.getState().update(space.id, { name: value });
    else setDraft(name);
  };
  const remove = async () => {
    const ok = await askConfirm({
      title: t('spaces.deleteTitle', { name }),
      message: t('spaces.deleteMessage'),
      confirmLabel: t('spaces.deleteConfirm'),
      cancelLabel: t('common.kit.cancel'),
      danger: true,
    });
    if (ok) await useSpaces.getState().remove(space.id);
  };
  const blocked = pages > 0 || alone;
  return (
    <tr>
      <td>
        <span className="space-cell-name">
          <SpaceDot color={space.color} />
          <input
            className="input space-rename"
            value={draft}
            maxLength={80}
            aria-label={t('spaces.rename', { name })}
            onChange={(e) => setDraft(e.target.value)}
            onBlur={rename}
            onKeyDown={(e) => {
              if (e.key === 'Enter') e.currentTarget.blur();
              if (e.key === 'Escape') {
                setDraft(name);
                e.stopPropagation();
              }
            }}
          />
        </span>
      </td>
      <td className="num space-count">{pages.toLocaleString(locale)}</td>
      <td>
        <Select
          value={space.color ?? NO_COLOR}
          options={colors}
          onChange={(color) => void useSpaces.getState().update(space.id, { color: color || null })}
          aria-label={t('spaces.color')}
          className="space-color"
        />
      </td>
      <td>
        <span className="space-order">
          <button
            type="button"
            className="icon-btn"
            disabled={first}
            aria-label={t('spaces.moveUp', { name })}
            title={t('spaces.moveUp', { name })}
            onClick={() => void useSpaces.getState().shift(space.id, -1)}
          >
            <ArrowUp size={15} />
          </button>
          <button
            type="button"
            className="icon-btn"
            disabled={last}
            aria-label={t('spaces.moveDown', { name })}
            title={t('spaces.moveDown', { name })}
            onClick={() => void useSpaces.getState().shift(space.id, 1)}
          >
            <ArrowDown size={15} />
          </button>
        </span>
      </td>
      <td>
        <button
          type="button"
          className="icon-btn danger"
          disabled={blocked}
          aria-label={t('spaces.delete', { name })}
          title={pages > 0 ? t('spaces.notEmpty') : t('spaces.delete', { name })}
          onClick={() => void remove()}
        >
          <Trash2 size={15} />
        </button>
      </td>
    </tr>
  );
}
