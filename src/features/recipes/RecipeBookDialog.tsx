import { BookOpen } from 'lucide-react';
import { useMemo, useState } from 'react';
import { Modal } from '@/bestiaire/Modal';
import { Select } from '@/bestiaire/Select';
import { Setting, Switch } from '@/components/ui';
import { useDatabase } from '@/features/database/context';
import { titleProperty } from '@/features/database/values';
import { currentLocale, describeError, t as translate, useT } from '@/i18n';
import { fr } from '@/i18n/locales/fr';
import { backend } from '@/lib/backend';
import { saveFile } from '@/lib/files';
import type { RecipeBookFormat } from '@/lib/recipes';
import { toast } from '@/store/toasts';
import { useWorkspace } from '@/store/workspace';
import { bookTexts } from '@/features/book/bookTexts';
import { recipeEntry, recipeSections } from './recipeBook';
import './cooking.css';

/**
 * Livre de recettes en PDF (D7.8) : choix des recettes (toutes, la vue affichée ou une
 * sélection), de la mise en page (A4, A5, deux par page en A4 paysage) et de la couverture ; le
 * cœur compose le livre (couverture, sommaire par catégorie, une fiche par page) hors du fil de
 * l'interface.
 */

type Scope = 'all' | 'view' | 'selection';

/** Nom de fichier sans caractères refusés par les systèmes. */
const fileName = (title: string) =>
  `${title.replace(/[\\/:*?"<>|]+/g, ' ').trim() || 'recettes'}.pdf`; // i18n-ignore

export function RecipeBookDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const t = useT();
  const { pageId, db, rows } = useDatabase();
  const pageTitle = useWorkspace((s) => s.pages.find((p) => p.id === pageId)?.title ?? '');
  const title = titleProperty(db);
  const [scope, setScope] = useState<Scope>(rows.length < db.rows.length ? 'view' : 'all');
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set());
  const [format, setFormat] = useState<RecipeBookFormat>('a4');
  const [bookTitle, setBookTitle] = useState(pageTitle);
  const [subtitle, setSubtitle] = useState('');
  const [cover, setCover] = useState(true);
  const [busy, setBusy] = useState(false);

  const chosen = useMemo(
    () =>
      scope === 'all'
        ? db.rows
        : scope === 'view'
          ? rows
          : db.rows.filter((r) => selected.has(r.id)),
    [scope, db.rows, rows, selected],
  );

  // Catégorie : la propriété Sélection du modèle (son nom dans la langue de l'interface ou en français).
  const category = db.properties.find(
    (p) =>
      p.type === 'select' &&
      [translate('samples.recipes.props.category'), fr.samples.recipes.props.category].some(
        (n) => n.localeCompare(p.name, undefined, { sensitivity: 'base' }) === 0,
      ),
  );

  const run = async () => {
    if (!chosen.length || busy) return;
    setBusy(true);
    try {
      const contents = await backend.getRowContents(pageId);
      const locale = currentLocale();
      const forPeople = (n: number) => translate('editor.recipe.forPeople', { count: n });
      const sections = recipeSections(category, chosen, (row) =>
        recipeEntry(db, row, contents[row.id], locale, forPeople),
      );
      const firstPhoto = sections.flatMap((s) => s.recipes).find((r) => r.photo)?.photo ?? null;
      const name = bookTitle.trim() || pageTitle || t('recipes.book.defaultTitle');
      const blob = await backend.recipeBookPdf({
        title: name,
        subtitle: subtitle.trim() || null,
        language: locale.split('-')[0],
        format,
        cover: cover ? firstPhoto : null,
        sections,
        contentsLabel: t('recipes.book.contents'),
        texts: bookTexts(locale),
      });
      if (await saveFile(fileName(name), blob)) {
        toast(t('recipes.book.done', { count: chosen.length }), 'success');
        onClose();
      }
    } catch (e) {
      toast(describeError(e), 'error');
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      className="recipe-book"
      width={620}
      title={t('recipes.book.title')}
      closeLabel={t('common.close')}
      footer={
        <>
          <button className="btn" onClick={onClose}>
            {t('common.kit.cancel')}
          </button>
          <button
            className="btn primary"
            disabled={!chosen.length || busy}
            aria-busy={busy}
            onClick={() => void run()}
          >
            <BookOpen size={15} aria-hidden />
            {busy
              ? t('recipes.book.composing')
              : t('recipes.book.export', { count: chosen.length })}
          </button>
        </>
      }
    >
      <div className="recipe-book-body">
        <label className="field">
          <span>{t('recipes.book.bookTitle')}</span>
          <input
            className="input"
            value={bookTitle}
            onChange={(e) => setBookTitle(e.target.value)}
          />
        </label>
        <label className="field">
          <span>{t('recipes.book.subtitle')}</span>
          <input className="input" value={subtitle} onChange={(e) => setSubtitle(e.target.value)} />
        </label>
        <Setting title={t('recipes.book.recipes')}>
          <Select<Scope>
            value={scope}
            onChange={setScope}
            aria-label={t('recipes.book.recipes')}
            options={[
              { value: 'all', label: t('recipes.book.scope.all', { count: db.rows.length }) },
              { value: 'view', label: t('recipes.book.scope.view', { count: rows.length }) },
              { value: 'selection', label: t('recipes.book.scope.selection') },
            ]}
          />
        </Setting>
        {scope === 'selection' && (
          <ul className="recipe-book-pick" aria-label={t('recipes.book.recipes')}>
            {db.rows.map((row) => (
              <li key={row.id}>
                <label>
                  <input
                    type="checkbox"
                    checked={selected.has(row.id)}
                    onChange={() =>
                      setSelected((s) => {
                        const next = new Set(s);
                        if (next.has(row.id)) next.delete(row.id);
                        else next.add(row.id);
                        return next;
                      })
                    }
                  />
                  <span>{String(row.cells[title.id] ?? '') || t('database.untitled')}</span>
                </label>
              </li>
            ))}
          </ul>
        )}
        <Setting title={t('recipes.book.layout')} desc={t('recipes.book.layoutHint')}>
          <Select<RecipeBookFormat>
            value={format}
            onChange={setFormat}
            aria-label={t('recipes.book.layout')}
            options={[
              { value: 'a4', label: t('recipes.book.formats.a4') },
              { value: 'a5', label: t('recipes.book.formats.a5') },
              { value: 'a4TwoUp', label: t('recipes.book.formats.a4TwoUp') },
            ]}
          />
        </Setting>
        <Setting title={t('recipes.book.cover')} desc={t('recipes.book.coverHint')}>
          <Switch on={cover} onChange={setCover} label={t('recipes.book.cover')} />
        </Setting>
        <p className="hint">{t('recipes.book.categoryHint')}</p>
      </div>
    </Modal>
  );
}
