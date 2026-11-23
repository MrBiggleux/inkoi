import { describeError, t } from '@/i18n';
import { useManuscript } from '@/store/manuscript';
import { toast } from '@/store/toasts';

/**
 * « Livre depuis un manuscrit Word… » (L1.11) : choix du .docx, lecture par le cœur, puis la
 * fenêtre du découpage (montée par `App.tsx` dès qu'un manuscrit est ouvert).
 */
export async function openManuscript(parentId: string | null = null) {
  try {
    await useManuscript.getState().open(parentId);
  } catch (error) {
    toast(t('manuscript.failed', { error: describeError(error) }), 'error');
  }
}
