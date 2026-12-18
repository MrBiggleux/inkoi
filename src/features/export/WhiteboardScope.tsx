import { useEffect, useMemo, useState } from 'react';
import { Select, type SelectItem } from '@/bestiaire/Select';
import { useLocale, useT } from '@/i18n';
import { backend } from '@/lib/backend';
import type { Page } from '@/lib/types';
import { useActiveBoard } from '@/features/whiteboard/activeBoard';
import type { SceneScope } from '@/features/whiteboard/scene';
import type { PngPlan } from './canvasLimit';

/*
 * Ce qui s'exporte d'un tableau blanc (ADR 0023 § 8, lot W1.5), dans la fenêtre d'export
 * existante, sans bouton ni barre de plus au-dessus de la page : tout le tableau, la sélection
 * (seulement s'il y en a une), ou un cadre (seulement s'il y en a). Les avis suivent le choix :
 * PNG réduit (taille estimée avant l'export), tableau qui attend un journal, tableau vide.
 *
 * Le moteur d'export (`whiteboard.ts`, la scène et ses mesures) est chargé à la demande, ici
 * comme à l'export : la fenêtre d'un document ne l'emporte pas.
 */

type ScopeKey = 'board' | 'selection' | `frame:${string}`;

const scopeOf = (key: ScopeKey, selection: readonly string[]): SceneScope =>
  key === 'board'
    ? { kind: 'board' }
    : key === 'selection'
      ? { kind: 'selection', ids: selection }
      : { kind: 'frame', id: key.slice('frame:'.length) };

interface Choices {
  frames: { id: string; title: string }[];
  /** Ce qui est choisi dans la vue et existe dans la page lue. */
  selection: string[];
  empty: boolean;
  preview: (scope: SceneScope) => PngPlan | null;
}

/** Les choix d'un tableau, lus de sa page entière (jamais de ce que la vue a monté). */
function useChoices(page: Page): Choices | null {
  const [choices, setChoices] = useState<Choices | null>(null);
  useEffect(() => {
    let live = true;
    void Promise.all([import('./whiteboard'), import('./canvasLimit')]).then(
      ([wb, { canvasLimits, planPng }]) => {
        if (!live) return;
        const board = wb.readBoardChoices(page.content);
        const active = useActiveBoard.getState();
        const selection =
          active.pageId === page.id ? active.selection.filter((id) => board.ids.has(id)) : [];
        setChoices({
          frames: board.frames,
          selection,
          empty: board.ids.size === 0,
          // Sans canevas qui peigne, rien à prévoir : l'export du PNG le dira.
          preview: (scope) => {
            if (!canvasLimits().side) return null;
            const { width, height } = wb.sceneSize(wb.pngPreview(page.content, scope));
            return planPng(width, height);
          },
        });
      },
    );
    return () => {
      live = false;
    };
  }, [page]);
  return choices;
}

export function WhiteboardScope({
  page,
  value,
  onChange,
}: {
  page: Page;
  value: SceneScope;
  onChange: (scope: SceneScope) => void;
}) {
  const t = useT();
  const locale = useLocale();
  const choices = useChoices(page);
  const [awaiting, setAwaiting] = useState(false);
  useEffect(() => {
    let live = true;
    void backend
      .awaitsJournal(page.id)
      .then((waits) => live && setAwaiting(waits))
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, [page.id]);

  const key: ScopeKey =
    value.kind === 'frame'
      ? `frame:${value.id}`
      : value.kind === 'selection'
        ? 'selection'
        : 'board';
  const options = useMemo<SelectItem<ScopeKey>[]>(() => {
    if (!choices) return [{ value: 'board', label: t('exporting.whiteboard.board') }];
    const items: SelectItem<ScopeKey>[] = [
      { value: 'board', label: t('exporting.whiteboard.board') },
    ];
    if (choices.selection.length)
      items.push({
        value: 'selection',
        label: t('exporting.whiteboard.selection', { count: choices.selection.length }),
      });
    if (choices.frames.length) {
      items.push('-');
      for (const [n, frame] of choices.frames.entries())
        items.push({
          value: `frame:${frame.id}`,
          label: frame.title
            ? t('exporting.whiteboard.frame', { title: frame.title })
            : t('exporting.whiteboard.untitledFrame', { n: n + 1 }),
        });
    }
    return items;
  }, [choices, t]);

  const plan = useMemo(() => (choices ? choices.preview(value) : null), [choices, value]);
  const reduced = plan?.reduced ?? null;
  const format = new Intl.NumberFormat(locale);
  const percent = plan
    ? new Intl.NumberFormat(locale, { style: 'percent', maximumSignificantDigits: 2 }).format(
        plan.scale,
      )
    : '';

  return (
    <>
      {awaiting && (
        <p className="page-notice" role="note">
          {t('exporting.whiteboard.awaiting')}
        </p>
      )}
      {choices?.empty && (
        <p className="page-notice" role="note">
          {t('exporting.whiteboard.empty')}
        </p>
      )}
      {/* Un seul choix (ni sélection ni cadre) : rien à choisir, la liste ne s'affiche pas. */}
      {options.length > 1 && (
        <label className="field">
          <span>{t('exporting.whiteboard.scope')}</span>
          <Select<ScopeKey>
            className="wide"
            aria-label={t('exporting.whiteboard.scope')}
            value={key}
            options={options}
            onChange={(next) => onChange(scopeOf(next, choices?.selection ?? []))}
          />
        </label>
      )}
      {reduced && plan && (
        <p className="page-notice" role="note">
          {t(`exporting.whiteboard.reduced.${reduced}`, {
            percent,
            width: format.format(plan.width),
            height: format.format(plan.height),
          })}
        </p>
      )}
    </>
  );
}
