import { Check, Copy, Pencil, Plus, Trash2 } from 'lucide-react';
import { useEffect, useState, type FormEvent } from 'react';
import { askConfirm } from '@/bestiaire/confirm';
import { useT } from '@/i18n';
import { useThemeStore } from '@/store/theme';
import { FONT_STACKS } from './tokens';

/**
 * Mes thèmes (#92, reprend #8) : enregistrer le thème actuel, en appliquer un d'un clic, le
 * renommer, le dupliquer ou le supprimer. Le thème personnel appliqué garde ses retouches.
 */
export function PersonalThemes() {
  const t = useT();
  const personal = useThemeStore((s) => s.personal);
  // Liste illisible : gardée telle quelle en base, rien ne s'y enregistre (`store/theme.ts`).
  const unreadable = useThemeStore((s) => s.personalUnreadable);
  // Illisible à la dernière lecture (erreur passagère) : relue à l'ouverture du panneau.
  useEffect(() => {
    void useThemeStore.getState().ensurePersonal();
  }, []);
  const activeId = useThemeStore((s) => s.theme.id);
  const store = useThemeStore.getState();
  const [name, setName] = useState('');
  const [renaming, setRenaming] = useState<string | null>(null);
  const [draft, setDraft] = useState('');

  const save = (e: FormEvent) => {
    e.preventDefault();
    store.savePersonal(name);
    setName('');
  };
  const rename = (id: string) => {
    store.renamePersonal(id, draft);
    setRenaming(null);
  };
  const remove = async (id: string, label: string) => {
    const ok = await askConfirm({
      title: t('appearance.personal.deleteConfirm.title', { name: label }),
      message: t('appearance.personal.deleteConfirm.message'),
      confirmLabel: t('appearance.personal.deleteConfirm.confirm'),
      danger: true,
    });
    if (ok) store.deletePersonal(id);
  };

  return (
    <div className="personal-themes">
      <form className="personal-save" onSubmit={save}>
        <input
          className="input"
          value={name}
          placeholder={t('appearance.personal.namePlaceholder')}
          aria-label={t('appearance.personal.nameLabel')}
          maxLength={60}
          onChange={(e) => setName(e.target.value)}
        />
        <button type="submit" className="btn small" disabled={unreadable}>
          <Plus size={13} aria-hidden /> {t('appearance.personal.save')}
        </button>
      </form>
      {unreadable ? (
        <p className="hint" role="status">
          {t('appearance.personal.unreadable')}
        </p>
      ) : personal.length === 0 ? (
        <p className="hint">{t('appearance.personal.empty')}</p>
      ) : (
        <ul className="personal-list">
          {personal.map((theme) => (
            <li key={theme.id} className={theme.id === activeId ? 'active' : ''}>
              {renaming === theme.id ? (
                <form
                  className="personal-rename"
                  onSubmit={(e) => {
                    e.preventDefault();
                    rename(theme.id);
                  }}
                >
                  <input
                    className="input"
                    autoFocus
                    value={draft}
                    maxLength={60}
                    aria-label={t('appearance.personal.renameLabel', { name: theme.name })}
                    onChange={(e) => setDraft(e.target.value)}
                    onKeyDown={(e) => e.key === 'Escape' && setRenaming(null)}
                    onBlur={() => rename(theme.id)}
                  />
                </form>
              ) : (
                <button
                  type="button"
                  className="personal-apply"
                  aria-label={t('appearance.personal.apply', { name: theme.name })}
                  aria-current={theme.id === activeId || undefined}
                  onClick={() => store.applyPersonal(theme.id)}
                >
                  <span
                    className="personal-sample"
                    data-palette={theme.palette}
                    style={{ fontFamily: FONT_STACKS[theme.typography.contentFont] }}
                    aria-hidden
                  >
                    Aa
                  </span>
                  <span className="personal-name">{theme.name}</span>
                  {theme.id === activeId && (
                    <span className="personal-active">
                      <Check size={12} aria-hidden /> {t('appearance.personal.active')}
                    </span>
                  )}
                </button>
              )}
              <button
                type="button"
                className="icon-btn"
                title={t('appearance.personal.rename')}
                aria-label={`${t('appearance.personal.rename')} · ${theme.name}`}
                onClick={() => {
                  setDraft(theme.name);
                  setRenaming(theme.id);
                }}
              >
                <Pencil size={14} aria-hidden />
              </button>
              <button
                type="button"
                className="icon-btn"
                title={t('appearance.personal.duplicate')}
                aria-label={`${t('appearance.personal.duplicate')} · ${theme.name}`}
                onClick={() => store.duplicatePersonal(theme.id)}
              >
                <Copy size={14} aria-hidden />
              </button>
              <button
                type="button"
                className="icon-btn"
                title={t('appearance.personal.delete')}
                aria-label={`${t('appearance.personal.delete')} · ${theme.name}`}
                onClick={() => void remove(theme.id, theme.name)}
              >
                <Trash2 size={14} aria-hidden />
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
