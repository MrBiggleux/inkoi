import { Sparkles } from 'lucide-react';
import { helpContent } from '@/help';
import { useLocale } from '@/i18n';
import { APP_VERSION, compareVersions, releasesIn } from '@/lib/releaseNotes';
import { useHelp } from '@/store/help';
import { useLanguageStore } from '@/store/language';
import { useOnboarding } from '@/store/onboarding';
import { Inline } from './Inline';

/**
 * Notes de version de l'aide : une carte par version, la version installée en tête ; celles
 * parues depuis la version précédemment utilisée sont marquées « Nouveau ».
 */
export function ReleaseNotes() {
  const language = useLanguageStore((s) => s.language);
  const locale = useLocale();
  const { releases: text } = helpContent(language);
  const previous = useOnboarding((s) => s.previousVersion);
  const setTopic = useHelp((s) => s.setTopic);
  // Dans la langue de l'interface (français à défaut de traduction de la version).
  const releases = releasesIn(language);
  // Une version de développement plus ancienne que le changelog : toutes les notes.
  const shown = releases.filter((r) => compareVersions(r.version, APP_VERSION) <= 0);
  const list = shown.length ? shown : releases;
  if (!list.length) return <p className="help-empty-notes">{text.empty}</p>;

  const sectionTitle = (title: string) => {
    const emoji = Object.keys(text.sections).find((e) => title.startsWith(e));
    return emoji ? `${emoji} ${text.sections[emoji]}` : title;
  };
  const date = (value: string | null) =>
    value ? new Date(`${value}T12:00:00`).toLocaleDateString(locale, { dateStyle: 'long' }) : '';

  return (
    <div className="release-notes">
      {text.note && <p className="faint">{text.note}</p>}
      {list.map((release, i) => {
        const isNew =
          previous !== null &&
          compareVersions(release.version, previous) > 0 &&
          compareVersions(release.version, APP_VERSION) <= 0;
        return (
          <section
            key={release.version}
            className={`release${isNew ? ' new' : ''}`}
            style={{ animationDelay: `${Math.min(i, 6) * 40}ms` }}
          >
            <header>
              <h3>{release.version}</h3>
              {release.version === APP_VERSION && (
                <span className="release-badge ok">{text.installed}</span>
              )}
              {isNew && (
                <span className="release-badge accent">
                  <Sparkles size={11} /> {text.isNew}
                </span>
              )}
              <span className="spacer" />
              <time dateTime={release.date ?? undefined}>{date(release.date)}</time>
            </header>
            {release.untranslated && text.untranslated && (
              <p className="faint release-untranslated">{text.untranslated}</p>
            )}
            {release.sections.map((section) => (
              <div key={section.title} className="release-section">
                <h4>{sectionTitle(section.title)}</h4>
                <ul>
                  {section.items.map((item, j) => (
                    <li key={j}>
                      <Inline text={item} onLink={setTopic} />
                    </li>
                  ))}
                </ul>
              </div>
            ))}
          </section>
        );
      })}
    </div>
  );
}
