import { CircleArrowUp } from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import { useT } from '@/i18n';
import { useUpdates, useUpdateToShow } from '@/store/updates';

/**
 * Pastille de la barre de titre quand une version plus récente est publiée (#72, reprise de
 * Gitsune) : un clic ouvre ses notes et l'installation. Pendant le téléchargement, elle en
 * montre l'avancement.
 */
export function UpdateBadge() {
  const t = useT();
  const info = useUpdateToShow();
  const phase = useUpdates((s) => s.phase);
  const progress = useUpdates((s) => s.progress);
  return (
    <AnimatePresence>
      {info && (
        <motion.button
          type="button"
          className="update-badge"
          title={t('updates.available', { version: info.version })}
          aria-label={t('updates.available', { version: info.version })}
          initial={{ opacity: 0, scale: 0.85 }}
          animate={{ opacity: 1, scale: 1 }}
          exit={{ opacity: 0, scale: 0.85 }}
          onClick={() => useUpdates.getState().showDialog(true)}
        >
          <CircleArrowUp size={14} aria-hidden />
          <span>
            {phase === 'downloading'
              ? `${Math.round(progress * 100)} %`
              : t('updates.badge', { version: info.version })}
          </span>
        </motion.button>
      )}
    </AnimatePresence>
  );
}
