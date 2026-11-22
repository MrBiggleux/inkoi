import { askConfirm } from '@/bestiaire/confirm';
import { t } from '@/i18n';
import { setAiGuard } from '@/lib/ai';
import { useLibrary } from '@/store/library';
import { useWorkspace } from '@/store/workspace';
import { readJournal } from './model';

/** Texte montré dans la confirmation, au plus. */
const SHOWN = 600;

/**
 * Journal intime (#111, ADR 0012) : une demande à l'IA faite depuis une entrée du journal n'est
 * envoyée qu'après une confirmation qui montre le texte envoyé. Aucune action automatique.
 */
export function installJournalAiGuard() {
  setAiGuard(async (request) => {
    const id = useWorkspace.getState().currentId;
    if (!id || !readJournal(useLibrary.getState().metas.get(id)?.appearance)) return true;
    const text =
      request.prompt.length > SHOWN ? `${request.prompt.slice(0, SHOWN)}…` : request.prompt;
    return askConfirm({
      title: t('journal.ai.title'),
      message: t('journal.ai.message', { text }),
      confirmLabel: t('journal.ai.send'),
    });
  });
}
