import { Plus, Trash2 } from 'lucide-react';
import { useEffect, useState } from 'react';
import { useT } from '@/i18n';
import { usePersonalActions } from '@/store/chat';
import './chat.css';

/**
 * Mes actions (#7) : consignes enregistrées (nom et texte), proposées dans le panneau Assistant
 * et dans le menu IA de la sélection. Gardées dans les réglages de l'appareil.
 */
export function PersonalActionsSettings() {
  const t = useT();
  const actions = usePersonalActions((s) => s.actions);
  const loaded = usePersonalActions((s) => s.loaded);
  const [name, setName] = useState('');
  const [prompt, setPrompt] = useState('');
  useEffect(() => {
    if (!loaded) void usePersonalActions.getState().load();
  }, [loaded]);
  const ready = name.trim() && prompt.trim();
  return (
    <div className="personal-actions">
      <h3>{t('ai.personal.title')}</h3>
      <p className="hint">{t('ai.personal.hint')}</p>
      {actions.length === 0 ? (
        <p className="hint">{t('ai.personal.empty')}</p>
      ) : (
        <ul className="personal-list">
          {actions.map((a) => (
            <li key={a.id}>
              <div>
                <strong>{a.name}</strong>
                <p className="faint">{a.prompt}</p>
              </div>
              <button
                className="icon-btn"
                aria-label={t('ai.personal.remove', { name: a.name })}
                title={t('ai.personal.remove', { name: a.name })}
                onClick={() => void usePersonalActions.getState().remove(a.id)}
              >
                <Trash2 size={15} aria-hidden />
              </button>
            </li>
          ))}
        </ul>
      )}
      <form
        className="personal-form"
        onSubmit={(e) => {
          e.preventDefault();
          if (!ready) return;
          void usePersonalActions.getState().add(name, prompt);
          setName('');
          setPrompt('');
        }}
      >
        <label className="field">
          <span>{t('ai.personal.name')}</span>
          <input
            className="input"
            value={name}
            maxLength={60}
            placeholder={t('ai.personal.namePlaceholder')}
            onChange={(e) => setName(e.target.value)}
          />
        </label>
        <label className="field">
          <span>{t('ai.personal.prompt')}</span>
          <textarea
            className="input"
            rows={3}
            value={prompt}
            placeholder={t('ai.personal.promptPlaceholder')}
            onChange={(e) => setPrompt(e.target.value)}
          />
        </label>
        <button type="submit" className="btn small" disabled={!ready}>
          <Plus size={13} aria-hidden /> {t('ai.personal.add')}
        </button>
      </form>
    </div>
  );
}
