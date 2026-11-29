import { ImagePlus, Search, X } from 'lucide-react';
import { useEffect, useMemo, useState, type KeyboardEvent } from 'react';
import { Select } from '@/bestiaire/Select';
import { useLocale, useT } from '@/i18n';
import { describeError } from '@/i18n/errors';
import { pickImageFile } from '@/lib/files';
import { isImageIcon } from '@/lib/pageIcon';
import { toast } from '@/store/toasts';
import {
  EMOJI_GROUPS,
  SKIN_TONES,
  loadCatalog,
  pushRecent,
  searchCatalog,
  withSkin,
  type CatalogEmoji,
  type EmojiGroup,
  type SkinTone,
} from './catalog';
import { IconTooLarge, iconFromFile, useCustomIcons } from './customIcons';
import './icons.css';

/** Préférences de cette machine (récents, teinte) : du confort, jamais une donnée à garder. */
const RECENTS_KEY = 'notylus-icon-recents';
const SKIN_KEY = 'notylus-icon-skin';
const read = <T,>(key: string, fallback: T): T => {
  try {
    const raw = localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : fallback;
  } catch {
    return fallback;
  }
};
const write = (key: string, value: unknown) => {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // Stockage indisponible (navigation privée) : rien de grave.
  }
};

/** Premier emoji de chaque catégorie, pour son onglet. */
const GROUP_ICONS: Record<EmojiGroup, string> = {
  smileys: '😀',
  people: '👋',
  animals: '🐻',
  food: '🍎',
  travel: '✈️',
  activities: '⚽',
  objects: '💡',
  symbols: '❤️',
  flags: '🏳️',
};
const TONE_SAMPLES = ['✋', '✋🏻', '✋🏼', '✋🏽', '✋🏾', '✋🏿'];
const COLUMNS = 9;

/** Flèches dans une grille de boutons : gauche, droite, haut et bas d'une ligne. */
function moveInGrid(e: KeyboardEvent<HTMLElement>) {
  const moves: Record<string, number> = {
    ArrowLeft: -1,
    ArrowRight: 1,
    ArrowUp: -COLUMNS,
    ArrowDown: COLUMNS,
  };
  const step = moves[e.key];
  if (!step) return;
  const buttons = [...e.currentTarget.querySelectorAll<HTMLButtonElement>('button.icon-cell')];
  const index = buttons.indexOf(document.activeElement as HTMLButtonElement);
  const next = buttons[index + step];
  if (index >= 0 && next) {
    e.preventDefault();
    next.focus();
  }
}

/**
 * Choix de l'icône d'une page (#290) : tous les emojis par catégorie (recherche dans la langue
 * de l'interface, récents, teinte de peau), ou une icône personnelle importée (image réduite,
 * gardée pour d'autres pages).
 */
export function IconPicker({
  current,
  onPick,
  label,
  removeLabel,
}: {
  current: string | null;
  onPick: (icon: string | null) => void;
  /** Nom du sélecteur ; par défaut, celui de l'icône d'une page. */
  label?: string;
  /** Bouton qui retire l'icône ; par défaut, « Utiliser l'icône du type » (page). */
  removeLabel?: string;
}) {
  const t = useT();
  const locale = useLocale();
  const [tab, setTab] = useState<'emoji' | 'custom'>(isImageIcon(current) ? 'custom' : 'emoji');
  const [catalog, setCatalog] = useState<CatalogEmoji[] | null>(null);
  const [query, setQuery] = useState('');
  const [group, setGroup] = useState<EmojiGroup>('smileys');
  const [tone, setTone] = useState<SkinTone>(() => read<SkinTone>(SKIN_KEY, 0));
  const [recents, setRecents] = useState<string[]>(() => read<string[]>(RECENTS_KEY, []));
  const custom = useCustomIcons((s) => s.icons);
  const customLoaded = useCustomIcons((s) => s.loaded);

  useEffect(() => {
    let cancelled = false;
    void loadCatalog(locale.split('-')[0]).then((list) => !cancelled && setCatalog(list));
    return () => {
      cancelled = true;
    };
  }, [locale]);
  useEffect(() => {
    if (!customLoaded) void useCustomIcons.getState().load();
  }, [customLoaded]);

  const shown = useMemo(() => {
    if (!catalog) return [];
    if (query.trim()) return searchCatalog(catalog, query);
    return catalog.filter((e) => e.group === group);
  }, [catalog, query, group]);

  const pick = (icon: string) => {
    const next = pushRecent(recents, icon);
    setRecents(next);
    write(RECENTS_KEY, next);
    onPick(icon);
  };

  const importIcon = async () => {
    const file = await pickImageFile();
    if (!file) return;
    try {
      const icon = await iconFromFile(file);
      await useCustomIcons.getState().add(icon);
      pick(icon);
    } catch (error) {
      toast(
        error instanceof IconTooLarge ? t('shell.icons.tooLarge') : describeError(error),
        'error',
      );
    }
  };

  return (
    <div className="icon-picker" role="group" aria-label={label ?? t('shell.pageHeader.iconTitle')}>
      <div className="icon-picker-tabs" role="tablist">
        {(['emoji', 'custom'] as const).map((id) => (
          <button
            key={id}
            role="tab"
            aria-selected={tab === id}
            className={tab === id ? 'active' : ''}
            onClick={() => setTab(id)}
          >
            {t(id === 'emoji' ? 'shell.icons.emojis' : 'shell.icons.custom')}
          </button>
        ))}
        <span className="spacer" />
        {current && (
          <button className="btn small ghost" onClick={() => onPick(null)}>
            {removeLabel ?? t('shell.pageHeader.useKindIcon')}
          </button>
        )}
      </div>

      {tab === 'emoji' ? (
        <>
          <div className="icon-picker-search">
            <label className="search">
              <Search size={14} aria-hidden />
              <input
                className="input"
                type="search"
                autoFocus
                value={query}
                placeholder={t('shell.icons.search')}
                aria-label={t('shell.icons.search')}
                onChange={(e) => setQuery(e.target.value)}
              />
            </label>
            <Select
              className="icon-tone"
              aria-label={t('shell.icons.skinTone')}
              value={String(tone)}
              options={SKIN_TONES.map((value) => ({
                value: String(value),
                label: TONE_SAMPLES[value],
              }))}
              onChange={(value) => {
                const next = Number(value) as SkinTone;
                setTone(next);
                write(SKIN_KEY, next);
              }}
            />
          </div>
          {!query.trim() && (
            <div className="icon-groups" role="tablist" aria-label={t('shell.icons.categories')}>
              {EMOJI_GROUPS.map((g) => (
                <button
                  key={g}
                  role="tab"
                  aria-selected={group === g}
                  className={group === g ? 'active' : ''}
                  title={t(`shell.icons.groups.${g}`)}
                  aria-label={t(`shell.icons.groups.${g}`)}
                  onClick={() => setGroup(g)}
                >
                  {GROUP_ICONS[g]}
                </button>
              ))}
            </div>
          )}
          {!query.trim() && recents.length > 0 && (
            <>
              <div className="icon-section">{t('shell.icons.recent')}</div>
              <div className="icon-cells" onKeyDown={moveInGrid}>
                {recents.map((icon) => (
                  <button key={icon} className="icon-cell" onClick={() => pick(icon)}>
                    {isImageIcon(icon) ? <img src={icon} alt="" /> : icon}
                  </button>
                ))}
              </div>
            </>
          )}
          <div className="icon-section">
            {query.trim()
              ? t('shell.icons.results', { count: shown.length })
              : t(`shell.icons.groups.${group}`)}
          </div>
          <div className="icon-cells scroll" onKeyDown={moveInGrid}>
            {!catalog && <span className="faint">{t('shell.icons.loading')}</span>}
            {shown.map((e) => {
              const emoji = withSkin(e, tone);
              return (
                <button
                  key={e.emoji}
                  className="icon-cell"
                  title={e.label}
                  aria-label={e.label}
                  onClick={() => pick(emoji)}
                >
                  {emoji}
                </button>
              );
            })}
          </div>
        </>
      ) : (
        <>
          <p className="hint">{t('shell.icons.customHint')}</p>
          <div className="icon-cells" onKeyDown={moveInGrid}>
            {custom.map((icon, i) => (
              <span key={icon} className="icon-custom">
                <button
                  className="icon-cell"
                  aria-label={t('shell.icons.customIcon', { index: i + 1 })}
                  onClick={() => pick(icon)}
                >
                  <img src={icon} alt="" />
                </button>
                <button
                  className="icon-remove-custom"
                  title={t('shell.icons.removeCustom')}
                  aria-label={t('shell.icons.removeCustom')}
                  onClick={() => void useCustomIcons.getState().remove(icon)}
                >
                  <X size={11} />
                </button>
              </span>
            ))}
          </div>
          <button className="btn small" onClick={() => void importIcon()}>
            <ImagePlus size={14} /> {t('shell.icons.import')}
          </button>
        </>
      )}
    </div>
  );
}
