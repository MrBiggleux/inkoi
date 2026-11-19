import { X } from 'lucide-react';
import { useEffect } from 'react';
import { Setting, Switch } from '@/components/ui';
import { useT } from '@/i18n';
import { SPELL_LANGUAGES, type SpellLanguage } from '@/lib/spell/languages';
import { useLanguageStore } from '@/store/language';
import { spellLanguages, useSpell } from '@/store/spell';

/**
 * Orthographe (#103) : soulignement des fautes (Hunspell, sur l'appareil), langues vérifiées et
 * dictionnaire personnel. Aucun mot ne quitte l'appareil.
 */
export function SpellSettings() {
  const t = useT();
  const loaded = useSpell((s) => s.loaded);
  const enabled = useSpell((s) => s.enabled);
  const languages = useSpell((s) => s.languages);
  const words = useSpell((s) => s.words);
  // Langues vérifiées pour de vrai : sans choix enregistré, celles de l'interface.
  useLanguageStore((s) => s.language);
  const effective = spellLanguages(languages);
  useEffect(() => {
    if (!loaded) void useSpell.getState().load();
  }, [loaded]);
  const toggle = (id: SpellLanguage) => {
    const next = effective.includes(id) ? effective.filter((l) => l !== id) : [...effective, id];
    // Au moins une langue : décocher la dernière ne ferait plus rien vérifier.
    if (next.length) void useSpell.getState().save({ languages: next });
  };
  return (
    <>
      <h3>{t('settings.spell.title')}</h3>
      <Setting title={t('settings.spell.enabled')} desc={t('settings.spell.enabledHint')}>
        <Switch
          on={enabled}
          label={t('settings.spell.enabled')}
          onChange={(on) => void useSpell.getState().save({ enabled: on })}
        />
      </Setting>
      <div className="field">
        <span id="spell-languages">{t('settings.spell.languages')}</span>
        <div className="spell-chips" role="group" aria-labelledby="spell-languages">
          {SPELL_LANGUAGES.map((l) => (
            <button
              key={l.id}
              type="button"
              className={`chip${effective.includes(l.id) ? ' on' : ''}`}
              aria-pressed={effective.includes(l.id)}
              disabled={!enabled}
              onClick={() => toggle(l.id)}
            >
              {l.name}
            </button>
          ))}
        </div>
      </div>
      <p className="hint">{t('settings.spell.languagesHint')}</p>
      <div className="field">
        <span>{t('settings.spell.words')}</span>
        {words.length === 0 ? (
          <p className="hint">{t('settings.spell.wordsEmpty')}</p>
        ) : (
          <ul className="spell-chips spell-words">
            {words.map((word) => (
              <li key={word} className="chip">
                {word}
                <button
                  type="button"
                  className="spell-remove"
                  aria-label={t('settings.spell.removeWord', { word })}
                  title={t('settings.spell.removeWord', { word })}
                  onClick={() => void useSpell.getState().removeWord(word)}
                >
                  <X size={12} aria-hidden />
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>
    </>
  );
}
