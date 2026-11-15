import { AlertCircle, BellRing, CheckCircle2, Info, X } from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import { useT } from '@/i18n';
import { useToasts, type ToastKind } from '@/store/toasts';

const ICONS: Record<ToastKind, typeof Info> = {
  info: Info,
  success: CheckCircle2,
  error: AlertCircle,
  reminder: BellRing,
};

export function Toasts() {
  const t = useT();
  const { toasts, dismiss } = useToasts();
  return (
    <div className="toasts" aria-live="polite">
      <AnimatePresence>
        {toasts.map((item) => {
          const Icon = ICONS[item.kind];
          return (
            <motion.div
              key={item.id}
              layout
              className={`toast ${item.kind}`}
              initial={{ opacity: 0, y: 12, scale: 0.97 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, scale: 0.97 }}
            >
              <Icon size={16} />
              <span>{item.message}</span>
              {item.action && (
                <button
                  className="btn small"
                  onClick={() => {
                    item.action!.run();
                    dismiss(item.id);
                  }}
                >
                  {item.action.label}
                </button>
              )}
              <button
                className="icon-btn small"
                onClick={() => dismiss(item.id)}
                aria-label={t('common.close')}
              >
                <X size={14} />
              </button>
            </motion.div>
          );
        })}
      </AnimatePresence>
    </div>
  );
}
