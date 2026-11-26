import { RotateCcw, Sparkles, Square } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Modal } from '@/bestiaire/Modal';
import { Select } from '@/bestiaire/Select';
import { AiProviderMark } from '@/features/ai/AiProviderMark';
import { describeError, useLocale, useT, type MessageKey } from '@/i18n';
import { languageName, providerName, startCompletion, type AiRun } from '@/lib/ai';
import { backend } from '@/lib/backend';
import { isEngineError } from '@/lib/backend/errors';
import type { PageSummary, SummaryRow, WidgetResult } from '@/lib/types';
import { useAi } from '@/store/ai';
import { useWorkspace } from '@/store/workspace';
import {
  jsonOf,
  PROPOSAL_SYSTEM,
  proposalPrompt,
  readProposals,
  SAMPLE_SIZES,
  type Proposal,
} from './aiProposal';
import type { Widget } from './model';
import { useBase } from './useBase';
import { ChartBody, ListBody, MetricBody, TimelineBody } from './widgets';
import type { DraftWidget } from './WidgetDialog';

type Run =
  | { status: 'idle' }
  | { status: 'running'; text: string }
  | { status: 'done'; proposals: Proposal[]; results: Map<string, WidgetResult> | null }
  | { status: 'error'; message: string };

/**
 * Tableau de bord proposé par l'IA (C6.4). L'utilisateur choisit la base (et sa vue), ce qu'il
 * veut suivre et s'il joint des lignes d'exemple (aucune par défaut) ; le texte envoyé est
 * montré avant l'envoi. Les widgets proposés s'affichent calculés sur la vraie base, chacun
 * avec sa raison ; seuls ceux que l'utilisateur coche sont ajoutés.
 */
export function AiDashboardDialog({
  onClose,
  onAdd,
}: {
  onClose: () => void;
  onAdd: (widgets: DraftWidget[]) => void;
}) {
  const t = useT();
  const locale = useLocale();
  const provider = useAi((s) => s.config?.provider);
  const pages = useWorkspace((s) => s.pages);
  const bases = useMemo(() => pages.filter((p: PageSummary) => p.kind === 'database'), [pages]);
  const [baseId, setBaseId] = useState(bases[0]?.id ?? '');
  const [viewId, setViewId] = useState('');
  const [sampleSize, setSampleSize] = useState(0);
  const [wish, setWish] = useState('');
  const [run, setRun] = useState<Run>({ status: 'idle' });
  const [kept, setKept] = useState<Set<number>>(new Set());
  const { views, properties } = useBase(baseId);
  const current = useRef<AiRun | null>(null);
  // Fermer la fenêtre arrête la demande en cours.
  useEffect(() => {
    return () => current.current?.cancel();
  }, []);

  // Lignes d'exemple, lues seulement si l'utilisateur en demande, pour les montrer avant l'envoi.
  const sampleKey = `${baseId}|${viewId}|${sampleSize}`;
  const [sample, setSample] = useState<{ key: string; rows: SummaryRow[] } | null>(null);
  useEffect(() => {
    if (!baseId || !sampleSize || !properties.length) return;
    let alive = true;
    const query = {
      source: 'database' as const,
      pageId: baseId,
      viewId: viewId || null,
      rows: {
        limit: sampleSize,
        propertyIds: properties.filter((p) => p.type !== 'files').map((p) => p.id),
      },
    };
    backend.dashboardRun([{ id: 'sample', query }]).then(
      ([result]) => alive && setSample({ key: sampleKey, rows: result?.rows ?? [] }),
      () => alive && setSample({ key: sampleKey, rows: [] }),
    );
    return () => {
      alive = false;
    };
  }, [baseId, viewId, sampleSize, sampleKey, properties]);
  const rows = useMemo(
    () => (sampleSize ? (sample?.key === sampleKey ? sample.rows : null) : []),
    [sampleSize, sample, sampleKey],
  );

  const base = bases.find((b) => b.id === baseId);
  const view = views.find((v) => v.id === viewId);
  const prompt = useMemo(
    () =>
      base && rows
        ? proposalPrompt(
            {
              base: base.title || t('dashboard.untitled'),
              view: view?.name ?? null,
              properties,
              sample: rows,
              wish,
            },
            languageName(locale, locale),
          )
        : '',
    [base, view, properties, rows, wish, locale, t],
  );

  const busy = run.status === 'running';
  const ready = !!provider && !!base && properties.length > 0 && rows !== null && !busy;

  const start = async () => {
    if (!ready) return;
    let received = '';
    setRun({ status: 'running', text: '' });
    const aiRun = startCompletion(
      { system: PROPOSAL_SYSTEM, prompt, maxTokens: 2048, effort: 'low' },
      (chunk) => {
        received += chunk;
        setRun({ status: 'running', text: received });
      },
    );
    current.current = aiRun;
    try {
      const result = await aiRun.done;
      if (current.current !== aiRun) return;
      if (result.cancelled) return setRun({ status: 'idle' });
      const proposals = readProposals(
        jsonOf(result.text || received),
        properties,
        baseId,
        viewId || null,
      );
      if (!proposals.length)
        return setRun({ status: 'error', message: t('dashboard.ai.unreadable') });
      setKept(new Set(proposals.map((_, i) => i)));
      setRun({ status: 'done', proposals, results: null });
      // Aperçu : les widgets proposés calculés par le cœur, en une seule demande.
      const results = await backend
        .dashboardRun(proposals.map((p, i) => ({ id: String(i), query: p.query })))
        .catch(() => []);
      if (current.current !== aiRun) return;
      setRun({ status: 'done', proposals, results: new Map(results.map((r) => [r.id, r])) });
    } catch (error) {
      if (current.current !== aiRun) return;
      setRun(
        isEngineError(error) && error.code === 'cancelled'
          ? { status: 'idle' }
          : { status: 'error', message: describeError(error) },
      );
    } finally {
      if (current.current === aiRun) current.current = null;
    }
  };

  const stop = () => current.current?.cancel();

  const add = () => {
    if (run.status !== 'done') return;
    onAdd(
      run.proposals
        .filter((_, i) => kept.has(i))
        .map((p) => ({ title: p.title, w: p.w, h: p.h, view: p.view, query: p.query })),
    );
    onClose();
  };

  const toggle = (i: number) =>
    setKept((set) => {
      const next = new Set(set);
      if (next.has(i)) next.delete(i);
      else next.add(i);
      return next;
    });

  const footer = busy ? (
    <button type="button" className="btn" onClick={stop}>
      <Square size={13} aria-hidden /> {t('dashboard.ai.stop')}
    </button>
  ) : (
    <>
      <button type="button" className="btn" onClick={onClose}>
        {t('common.kit.cancel')}
      </button>
      {run.status === 'done' ? (
        <>
          <button type="button" className="btn" onClick={() => setRun({ status: 'idle' })}>
            <RotateCcw size={13} aria-hidden /> {t('dashboard.ai.back')}
          </button>
          <button type="button" className="btn primary" disabled={!kept.size} onClick={add}>
            {t('dashboard.ai.add', { count: kept.size })}
          </button>
        </>
      ) : (
        <button
          type="button"
          className="btn primary"
          disabled={!ready}
          onClick={() => void start()}
        >
          <Sparkles size={14} aria-hidden /> {t('dashboard.ai.propose')}
        </button>
      )}
    </>
  );

  return (
    <Modal
      open
      onClose={onClose}
      title={t('dashboard.ai.title')}
      closeLabel={t('common.close')}
      width={720}
      footer={footer}
    >
      <div className="modal-body dashboard-form dashboard-ai">
        {run.status === 'done' ? (
          <Proposals
            proposals={run.proposals}
            results={run.results}
            kept={kept}
            onToggle={toggle}
          />
        ) : (
          <>
            {!bases.length && <p className="hint">{t('dashboard.editor.noBase')}</p>}
            <div className="dashboard-form-row">
              <label className="field">
                <span>{t('dashboard.editor.base')}</span>
                <Select
                  className="setting-select"
                  aria-label={t('dashboard.editor.base')}
                  value={baseId}
                  placeholder={t('dashboard.editor.chooseBase')}
                  options={bases.map((b) => ({
                    value: b.id,
                    label: b.title || t('dashboard.untitled'),
                  }))}
                  onChange={(id) => {
                    setBaseId(id);
                    setViewId('');
                  }}
                  disabled={busy}
                />
              </label>
              <label className="field">
                <span>{t('dashboard.editor.view')}</span>
                <Select
                  className="setting-select"
                  aria-label={t('dashboard.editor.view')}
                  value={viewId}
                  options={[
                    { value: '', label: t('dashboard.editor.allRows') },
                    ...views.map((v) => ({ value: v.id, label: v.name })),
                  ]}
                  onChange={setViewId}
                  disabled={busy}
                />
              </label>
            </div>
            <label className="field full">
              <span>{t('dashboard.ai.wish')}</span>
              <textarea
                className="input"
                rows={2}
                value={wish}
                placeholder={t('dashboard.ai.wishPlaceholder')}
                onChange={(e) => setWish(e.target.value)}
                disabled={busy}
                data-autofocus
              />
            </label>
            <label className="field">
              <span>{t('dashboard.ai.sample')}</span>
              <Select
                className="setting-select"
                aria-label={t('dashboard.ai.sample')}
                value={String(sampleSize)}
                options={SAMPLE_SIZES.map((n) => ({
                  value: String(n),
                  label: n
                    ? t('dashboard.ai.sampleRows', { count: n })
                    : t('dashboard.ai.noSample'),
                }))}
                onChange={(v) => setSampleSize(Number(v))}
                disabled={busy}
              />
            </label>
            {provider && (
              <p className="dashboard-ai-sent">
                <AiProviderMark provider={provider} size={16} />
                <span>
                  {t(sampleSize ? 'dashboard.ai.sentSample' : 'dashboard.ai.sentSchema', {
                    provider: providerName(provider, t),
                  })}
                </span>
              </p>
            )}
            {prompt && (
              <details className="dashboard-ai-prompt">
                <summary>{t('dashboard.ai.showPrompt')}</summary>
                <pre>{prompt}</pre>
              </details>
            )}
            {busy && (
              <p className="faint" role="status">
                {t('dashboard.ai.running', { count: run.text.length })}
              </p>
            )}
            {run.status === 'error' && (
              <p className="dashboard-error" role="alert">
                {run.message}
              </p>
            )}
          </>
        )}
      </div>
    </Modal>
  );
}

/** Widgets proposés : case à cocher, titre, raison, et aperçu calculé sur la base. */
function Proposals({
  proposals,
  results,
  kept,
  onToggle,
}: {
  proposals: Proposal[];
  results: Map<string, WidgetResult> | null;
  kept: Set<number>;
  onToggle: (i: number) => void;
}) {
  const t = useT();
  return (
    <>
      <p className="hint">{t('dashboard.ai.review')}</p>
      <ul className="dashboard-ai-list">
        {proposals.map((p, i) => {
          const widget: Widget = { id: String(i), x: 0, y: 0, ...p };
          const result = results?.get(String(i));
          const type = p.view.type;
          return (
            <li key={i} className={kept.has(i) ? 'kept' : undefined}>
              <label className="dashboard-ai-head">
                <input type="checkbox" checked={kept.has(i)} onChange={() => onToggle(i)} />
                <strong>{p.title || t('dashboard.untitled')}</strong>
                <span className="faint">{t(`dashboard.types.${type}` as MessageKey)}</span>
              </label>
              {p.reason && <p className="dashboard-ai-reason">{p.reason}</p>}
              <div className={`dashboard-ai-preview view-${type}`}>
                {!result ? (
                  <p className="faint">{t('dashboard.computing')}</p>
                ) : result.error ? (
                  <p className="dashboard-error">{t('dashboard.errors.failed')}</p>
                ) : type === 'chart' ? (
                  <ChartBody widget={widget} result={result} />
                ) : type === 'list' ? (
                  <ListBody widget={widget} result={result} />
                ) : type === 'timeline' ? (
                  <TimelineBody widget={widget} result={result} />
                ) : (
                  <MetricBody widget={widget} result={result} />
                )}
              </div>
            </li>
          );
        })}
      </ul>
    </>
  );
}
