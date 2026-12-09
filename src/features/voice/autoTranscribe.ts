/**
 * Transcription automatique des notes vocales : une file, une note à la fois, par le moteur de
 * l'appareil seulement (`transcribeRun`). Aucun son ne part jamais d'ici vers un fournisseur d'IA :
 * cela reste le choix fait à la main, note par note, dans `TranscribeDialog`.
 *
 * La file ne vit que dans la fenêtre principale. Elle est gardée sur l'appareil (identifiants
 * seulement, jamais le son ni le texte) : une transcription coupée par une fermeture reprend au
 * lancement suivant.
 */
import { create } from 'zustand';
import { askConfirm } from '@/bestiaire/confirm';
import { describeError, t } from '@/i18n';
import { attachmentKind, formatSize } from '@/lib/attachments';
import { backend } from '@/lib/backend';
import { BackendError, isEngineError, type EngineError } from '@/lib/backend/errors';
import {
  readTranscribeLanguage,
  readTranscribeModel,
  type Transcript,
  type TranscribeLanguage,
  type TranscribeModel,
} from '@/lib/transcribe';
import { useJournalLock } from '@/store/journalLock';
import { toast } from '@/store/toasts';
import { useWorkspace } from '@/store/workspace';
import { attachmentPcm } from './decode';
import type { VoicePlace } from './insertTranscript';
import { stoppable } from './stoppable';

const PREFS_KEY = 'inkoi.transcribe.auto';
const QUEUE_KEY = 'inkoi.transcribe.queue';
/**
 * Départs d'une même transcription avant de renoncer. Seul un arrêt brutal en consomme un : une
 * note qui fait tomber l'application ne doit pas la faire tomber à chaque lancement.
 */
const MAX_STARTS = 2;

export interface AutoPrefs {
  enabled: boolean;
  model: TranscribeModel['id'];
  language: TranscribeLanguage;
}

/** `empty` : aucune parole ; `unreadable` : son illisible ; `interrupted` : arrêts répétés. */
type Failure =
  'empty' | 'unreadable' | 'interrupted' | Pick<EngineError, 'code' | 'subject' | 'detail'>;

export interface TranscribeJob extends VoicePlace {
  /** `writing` : le texte reconnu rejoint la page, il n'y a plus rien à annuler. */
  state: 'waiting' | 'running' | 'writing' | 'failed';
  /** Avancement en pour cent ; `null` tant que le son est en cours de lecture. */
  percent: number | null;
  starts: number;
  failure?: Failure;
}

interface AutoTranscribeState {
  prefs: AutoPrefs;
  jobs: TranscribeJob[];
  /** Téléchargement d'un modèle demandé par le réglage. */
  download: { model: TranscribeModel; done: number } | null;
}

function readJson(key: string): unknown {
  try {
    return JSON.parse(localStorage.getItem(key) ?? 'null');
  } catch {
    return null;
  }
}

function writeJson(key: string, value: unknown) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // Stockage indisponible : la file reste en mémoire.
  }
}

function readPrefs(): AutoPrefs {
  const raw = (readJson(PREFS_KEY) ?? {}) as Partial<AutoPrefs>;
  return {
    enabled: raw.enabled === true,
    model: readTranscribeModel(raw.model),
    language: readTranscribeLanguage(raw.language),
  };
}

/** File gardée du lancement d'avant ; désactivée depuis, il n'en reste que les échecs à montrer. */
function readQueue({ enabled }: AutoPrefs): TranscribeJob[] {
  const saved = readJson(QUEUE_KEY);
  return (Array.isArray(saved) ? (saved as TranscribeJob[]) : [])
    .filter((job) => job?.attachmentId && job.pageId && (enabled || job.state === 'failed'))
    .map((job): TranscribeJob => {
      if (job.state === 'failed') return job;
      const starts = Number(job.starts) || 0;
      return starts >= MAX_STARTS
        ? { ...job, state: 'failed', percent: null, failure: 'interrupted' }
        : { ...job, state: 'waiting', percent: null, starts };
    });
}

// La file est lue avec le réglage, avant tout ajout : une note mise en file avant la reprise
// (`resumeAutoTranscription`) s'ajoute à elle au lieu de l'effacer.
export const useAutoTranscribe = create<AutoTranscribeState>(() => {
  const prefs = readPrefs();
  return { prefs, jobs: readQueue(prefs), download: null };
});

/** Transcription automatique d'une note vocale : en attente, en cours ou en échec. */
export const useTranscribeJob = (attachmentId: string | null) =>
  useAutoTranscribe((s) => s.jobs.find((job) => job.attachmentId === attachmentId));

const { getState, setState } = useAutoTranscribe;

function setJobs(jobs: TranscribeJob[]) {
  setState({ jobs });
  writeJson(QUEUE_KEY, jobs);
}

const jobOf = (attachmentId: string) =>
  getState().jobs.find((job) => job.attachmentId === attachmentId);

const patchJob = (attachmentId: string, patch: Partial<TranscribeJob>) =>
  setJobs(
    getState().jobs.map((job) => (job.attachmentId === attachmentId ? { ...job, ...patch } : job)),
  );

function removeJob(attachmentId: string) {
  unblock(attachmentId);
  recognized.delete(attachmentId);
  setJobs(getState().jobs.filter((job) => job.attachmentId !== attachmentId));
}

/** Note en cours. Arrêtée (`stop`), qui l'a arrêtée a déjà dit ce qu'elle devient. */
interface Run {
  attachmentId: string;
  stop: AbortController;
  /** Arrêts brutaux déjà comptés avant ce départ. */
  starts: number;
  /** Le texte est reconnu et rejoint la page : trop tard pour l'arrêter. */
  writing: boolean;
  /** `epoch` au moment où l'état de la page a été demandé. */
  epoch: number;
  /** Verrouillages du journal au départ : après un autre, rien du texte n'est gardé. */
  locks: number;
}

let current: Run | null = null;
let working: Promise<void> | null = null;
/** Transcriptions à la main en cours, ou fermeture de l'application : la file attend. */
let holds = 0;
/**
 * Notes dont la page ne peut pas être écrite pour l'instant (journal verrouillé, lecture seule) :
 * elles laissent passer les suivantes. La valeur cesse d'écouter le retour en écriture de la page.
 */
const blocked = new Map<string, () => void>();
/** Compte les rechargements qui peuvent rendre une page à l'écriture (voir `block`). */
let epoch = 0;
/**
 * Texte reconnu d'une note dont la page est passée en lecture seule entre-temps : il attend avec
 * elle, en mémoire seulement, au lieu d'être recalculé. Jamais après un verrouillage du journal, ni
 * si le modèle ou la langue ont changé (`with`).
 */
const recognized = new Map<string, { transcript: Transcript; with: string }>();

const recognizedWith = ({ model, language }: AutoPrefs) => `${model}/${language}`;
const journalLocks = () => useJournalLock.getState().generation;

const isDue = (job: TranscribeJob) => job.state === 'waiting' && !blocked.has(job.attachmentId);

function unblock(attachmentId: string) {
  blocked.get(attachmentId)?.();
  blocked.delete(attachmentId);
}

/**
 * La note attend que sa page se rouvre à l'écriture. Si quelque chose s'est rechargé depuis que
 * l'état de la page a été lu, il est peut-être dépassé : la file la reprend tout de suite.
 */
function block(job: TranscribeJob, run: Run, whenWritable: Writer['whenWritable']) {
  const { attachmentId } = job;
  // Sortie de la file pendant son écriture (réglage désactivé) : plus rien à attendre.
  if (run.epoch !== epoch || !jobOf(attachmentId)) return;
  const wake = () => {
    unblock(attachmentId);
    work();
  };
  blocked.set(attachmentId, whenWritable(job, wake));
}

/** Chargé avec la première note : il tire l'éditeur. */
type Writer = typeof import('./insertTranscript');

/** Texte de la note, ou `null` si elle s'arrête là (arrêtée, son illisible, aucune parole). */
async function recognize({ attachmentId }: TranscribeJob, run: Run): Promise<Transcript | null> {
  const { signal } = run.stop;
  patchJob(attachmentId, { state: 'running', percent: null, starts: run.starts + 1 });
  const { model, language } = getState().prefs;
  const models = await backend.transcribeModels();
  if (!models.some((m) => m.id === model && m.installed))
    throw new BackendError('transcribeModelMissing');
  if (signal.aborted) return null;
  const pcm = await attachmentPcm(attachmentId).catch((error: unknown) => {
    if (isEngineError(error)) throw error;
    return null;
  });
  if (signal.aborted) return null;
  if (!pcm) {
    patchJob(attachmentId, { state: 'failed', failure: 'unreadable' });
    return null;
  }
  const transcript = await stoppable(signal, (opId) =>
    backend.transcribeRun({ opId, model, language, pcm }, ({ done, total }) => {
      if (signal.aborted) return;
      const percent = total ? Math.round((done / total) * 100) : 0;
      // L'avancement ne s'écrit pas sur l'appareil : seulement à l'écran.
      setState(({ jobs }) => ({
        jobs: jobs.map((j) => (j.attachmentId === attachmentId ? { ...j, percent } : j)),
      }));
    }),
  );
  if (transcript.segments.length) return transcript;
  patchJob(attachmentId, { state: 'failed', failure: 'empty' });
  return null;
}

async function transcribe(job: TranscribeJob, run: Run, writer: Writer): Promise<void> {
  const { attachmentId } = job;
  // Avant de lire le son : ni travail perdu, ni son d'une entrée verrouillée du journal.
  const state = await writer.voiceNoteState(job);
  if (run.stop.signal.aborted) return;
  if (state === 'blocked') return block(job, run, writer.whenWritable);
  if (state !== 'ready') return removeJob(attachmentId);
  const key = recognizedWith(getState().prefs);
  const kept = recognized.get(attachmentId);
  const transcript = kept?.with === key ? kept.transcript : await recognize(job, run);
  if (!transcript) return;
  run.writing = true;
  run.epoch = epoch;
  patchJob(attachmentId, { state: 'writing', percent: 100 });
  try {
    await writer.insertTranscript(job, transcript);
  } catch (error) {
    // Page en lecture seule, ou qui attend son journal (#646) : le texte reconnu est gardé pour
    // la reprise.
    const readOnly =
      isEngineError(error) &&
      (error.code === 'readOnlyContent' || error.code === 'awaitingJournal');
    if (readOnly && jobOf(attachmentId) && run.locks === journalLocks())
      recognized.set(attachmentId, { transcript, with: key });
    throw error;
  }
  removeJob(attachmentId);
}

/** Ce que devient une note dont la transcription a levé une erreur. */
function settleFailure(job: TranscribeJob, run: Run, writer: Writer | undefined, error: unknown) {
  const { attachmentId } = job;
  const { code, subject, detail } = isEngineError(error)
    ? error
    : { code: 'transcribeFailed' as const, subject: undefined, detail: undefined };
  // Page ou son supprimés entre-temps : plus personne à qui le dire.
  if (code === 'pageNotFound' || code === 'invalidAttachment') return removeJob(attachmentId);
  // Page refermée à l'écriture pendant la transcription, ou qui attend son journal (#646) : la
  // note attend qu'elle se rouvre (une synchronisation la relance).
  if (
    writer &&
    (code === 'journalLocked' || code === 'readOnlyContent' || code === 'awaitingJournal')
  ) {
    patchJob(attachmentId, { state: 'waiting', percent: null, starts: run.starts });
    return block(job, run, writer.whenWritable);
  }
  patchJob(attachmentId, { state: 'failed', failure: { code, subject, detail } });
}

async function workThrough() {
  while (!holds) {
    const job = getState().jobs.find(isDue);
    if (!job) return;
    const { attachmentId, starts } = job;
    const stop = new AbortController();
    const run: Run = { attachmentId, starts, stop, writing: false, epoch, locks: journalLocks() };
    current = run;
    let writer: Writer | undefined;
    try {
      // Dans le `try` : un module qui ne se charge pas est un échec de la note, pas de la file.
      writer = await import('./insertTranscript');
      await transcribe(job, run, writer);
    } catch (error) {
      if (!stop.signal.aborted) settleFailure(job, run, writer, error);
    } finally {
      current = null;
    }
  }
}

function work() {
  if (working || holds) return;
  working = workThrough().finally(() => {
    working = null;
    // Une note ajoutée pendant que la file se terminait.
    if (getState().jobs.some(isDue)) work();
  });
}

// Déverrouiller le journal, recevoir l'état d'une page ou la rouvrir passe par ici.
useWorkspace.subscribe((now, before) => {
  if (now.revisions === before.revisions && now.currentId === before.currentId) return;
  epoch++;
  if (!blocked.size) return;
  for (const attachmentId of [...blocked.keys()]) unblock(attachmentId);
  work();
});
// Journal verrouillé : rien du texte d'une entrée ne reste en mémoire (ADR 0012).
useJournalLock.subscribe((now, before) => {
  if (now.generation !== before.generation) recognized.clear();
});

/** Met des notes vocales en file, si la transcription automatique est activée. */
export function autoTranscribe(places: VoicePlace[]) {
  if (!getState().prefs.enabled) return;
  const added = places.filter((place) => !jobOf(place.attachmentId));
  if (!added.length) return;
  setJobs([
    ...getState().jobs,
    ...added.map((place) => ({ ...place, state: 'waiting' as const, percent: null, starts: 0 })),
  ]);
  work();
}

/** Sons d'une page que l'on vient de créer (note rapide, écrite par une autre fenêtre). */
export async function autoTranscribePage(pageId: string) {
  if (!getState().prefs.enabled) return;
  const { content } = await backend.getPage(pageId);
  const blocks = (
    content as { content?: { type: string; attrs?: Record<string, string> }[] } | null
  )?.content;
  autoTranscribe(
    (blocks ?? []).flatMap(({ type, attrs }) =>
      type === 'attachment' && attrs && attachmentKind(attrs.mime, attrs.name, attrs.id) === 'audio'
        ? [{ pageId, attachmentId: attrs.id }]
        : [],
    ),
  );
}

/** Arrête la transcription d'une note, la retire de la file, ou efface son échec. */
export function forgetTranscription(attachmentId: string) {
  if (!jobOf(attachmentId)) return;
  removeJob(attachmentId);
  if (current?.attachmentId === attachmentId && !current.writing) current.stop.abort();
}

/**
 * Transcription demandée à la main : elle passe devant. Celle en cours s'arrête et reprendra du
 * début (`ready` : elle a rendu la main) ; la file repart à `release`, à appeler dans tous les cas.
 */
export function holdAutoTranscription(): { ready: Promise<void>; release: () => void } {
  holds++;
  if (current) {
    // Ce départ n'est pas un arrêt brutal, même si le texte est en train de rejoindre la page.
    const { attachmentId, starts, writing, stop } = current;
    patchJob(attachmentId, writing ? { starts } : { state: 'waiting', percent: null, starts });
    if (!writing) stop.abort();
  }
  let held = true;
  return {
    ready: working ?? Promise.resolve(),
    release: () => {
      if (!held) return;
      held = false;
      holds--;
      work();
    },
  };
}

/**
 * Avant de quitter : la transcription en cours s'arrête, et reprendra au lancement suivant. Un
 * texte en train de rejoindre sa page est attendu ; rend alors vrai (la page est à enregistrer).
 */
export async function suspendAutoTranscription(): Promise<boolean> {
  const writing = current?.writing ?? false;
  const { ready } = holdAutoTranscription();
  if (writing) await ready;
  return writing;
}

/**
 * Au lancement : reprend ce qu'une fermeture a laissé en plan. Les échecs gardés dont la page ou le
 * son n'existent plus (supprimés, autre dossier de données), ou qui sont transcrits, sont oubliés.
 */
export function resumeAutoTranscription() {
  work();
  void (async () => {
    const failed = getState().jobs.filter((job) => job.state === 'failed');
    if (!failed.length) return;
    const { voiceNoteState } = await import('./insertTranscript');
    for (const job of failed) {
      const state = await voiceNoteState(job).catch(() => 'ready');
      if (state === 'done' || state === 'gone') forgetTranscription(job.attachmentId);
    }
  })();
}

/** Raison d'un échec, dans la langue de l'interface. */
export function failureText(failure: Failure | undefined): string {
  if (failure === 'empty') return t('voice.transcribe.empty');
  if (failure === 'unreadable' || failure === 'interrupted') return t(`voice.auto.${failure}`);
  return describeError(failure ?? { code: 'transcribeFailed' });
}

function savePrefs(patch: Partial<AutoPrefs>) {
  const prefs = { ...getState().prefs, ...patch };
  setState({ prefs });
  writeJson(PREFS_KEY, prefs);
  if (prefs.enabled) return;
  // Désactivée : plus rien ne part, et ce qui attendait s'arrête.
  for (const job of getState().jobs)
    if (job.state !== 'failed') forgetTranscription(job.attachmentId);
}

/** Question ou téléchargement en cours : une seconde demande n'en ouvre pas une autre. */
let changing = false;
let stopDownload = new AbortController();

/**
 * Change le réglage. Le modèle utilisé doit être installé : sinon son téléchargement est proposé,
 * avec sa taille, et rien ne change s'il est refusé, annulé ou s'il échoue.
 */
export async function setAutoPrefs(patch: Partial<AutoPrefs>): Promise<void> {
  const next = { ...getState().prefs, ...patch };
  if (!next.enabled || (patch.enabled === undefined && patch.model === undefined))
    return savePrefs(patch);
  if (changing) return;
  changing = true;
  try {
    const model = (await backend.transcribeModels()).find((m) => m.id === next.model);
    if (!model) throw new BackendError('transcribeModelMissing');
    // Le modèle vérifié est celui qui servira, même si un autre a été choisi entre-temps.
    if (model.installed || (await downloadModel(model))) savePrefs({ ...patch, model: model.id });
  } catch (error) {
    if (!(isEngineError(error) && error.code === 'cancelled')) toast(describeError(error), 'error');
  } finally {
    changing = false;
  }
}

async function downloadModel(model: TranscribeModel): Promise<boolean> {
  const size = formatSize(model.size);
  const accepted = await askConfirm({
    title: t('voice.auto.download.title', { model: t(`voice.transcribe.models.${model.id}`) }),
    message: t('voice.auto.download.message', { size }),
    confirmLabel: t('voice.auto.download.confirm', { size }),
  });
  if (!accepted) return false;
  stopDownload = new AbortController();
  setState({ download: { model, done: 0 } });
  try {
    await stoppable(stopDownload.signal, (opId) =>
      backend.transcribeDownload(opId, model.id, ({ done }) =>
        setState({ download: { model, done } }),
      ),
    );
    return true;
  } finally {
    setState({ download: null });
  }
}

export const cancelModelDownload = () => stopDownload.abort();
