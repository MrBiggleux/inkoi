import { Pause, Play, Square, Timer as TimerIcon } from 'lucide-react';
import { useT } from '@/i18n';
import { formatClock, type Step } from './steps';
import { remaining, useTimers } from './timers';

/** Minuteur d'une étape : démarrer, mettre en pause, reprendre, arrêter. */
export function StepTimer({
  step,
  seconds,
  label,
  large = false,
}: {
  step: Step;
  seconds: number;
  label: string;
  /** Mode « en cuisine » : gros chiffres. */
  large?: boolean;
}) {
  const t = useT();
  const timer = useTimers((s) => s.timers[step.id]);
  const now = useTimers((s) => s.now);
  const { start, pause, resume, stop } = useTimers.getState();
  if (!timer)
    return (
      <button
        className={`btn recipe-timer${large ? ' large' : ''}`}
        onClick={() => start(step.id, label, seconds)}
        aria-label={t('editor.recipe.startTimer', { time: formatClock(seconds), step: label })}
      >
        <TimerIcon size={15} aria-hidden /> {formatClock(seconds)}
      </button>
    );
  const left = remaining(timer, now);
  const running = timer.endsAt !== null;
  return (
    <span className={`recipe-timer${running ? ' running' : ''}${large ? ' large' : ''}`}>
      <span
        className="recipe-timer-clock"
        role="timer"
        aria-label={t('editor.recipe.timeLeft', { time: formatClock(left) })}
      >
        {formatClock(left)}
      </span>
      <span className="recipe-timer-bar" aria-hidden>
        <span style={{ inlineSize: `${(1 - left / timer.total) * 100}%` }} />
      </span>
      <button
        className="icon-btn"
        aria-label={t(running ? 'editor.recipe.pause' : 'editor.recipe.resume')}
        onClick={() => (running ? pause(step.id) : resume(step.id))}
      >
        {running ? <Pause size={15} aria-hidden /> : <Play size={15} aria-hidden />}
      </button>
      <button
        className="icon-btn"
        aria-label={t('editor.recipe.stop')}
        onClick={() => stop(step.id)}
      >
        <Square size={14} aria-hidden />
      </button>
    </span>
  );
}
