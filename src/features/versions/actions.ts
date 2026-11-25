/**
 * Restaurer une version (V1.4, ADR 0018 §4) depuis l'interface : le cœur garde l'état courant
 * (`before-restore`) puis écrit la version ; ici, seulement ce qui doit suivre à l'écran.
 */
import { describeError, t } from '@/i18n';
import { backend } from '@/lib/backend';
import { flushPendingSaves } from '@/lib/hooks';
import { useLibrary } from '@/store/library';
import { toast, useToasts } from '@/store/toasts';
import { useVersions } from '@/store/versions';
import { settleWrites, useWorkspace } from '@/store/workspace';

/** Relit la page (l'éditeur repart du nouvel état), les métadonnées et la liste des versions. */
async function reload(pageId: string) {
  await useWorkspace.getState().refresh([pageId]);
  await useLibrary.getState().load();
  useVersions.getState().changed();
}

/**
 * Remet la page dans l'état de la version, puis propose « Annuler » : restaurer à son tour la
 * version gardée juste avant (la plus récente de la page après la restauration).
 */
export async function restoreVersion(pageId: string, versionId: string): Promise<boolean> {
  try {
    // Ce qui reste à l'écran part d'abord dans la base : la version d'avant le garde.
    flushPendingSaves();
    await settleWrites();
    await backend.restoreVersion(versionId);
  } catch (error) {
    toast(describeError(error), 'error');
    return false;
  }
  useVersions.getState().closePreview();
  await reload(pageId);
  const [before] = await backend.listVersions(pageId);
  useToasts.getState().push({
    kind: 'success',
    message: t('versions.restore.done'),
    action: before && {
      label: t('versions.restore.undo'),
      run: () =>
        void backend.restoreVersion(before.id).then(
          () => reload(pageId),
          (error: unknown) => toast(describeError(error), 'error'),
        ),
    },
  });
  return true;
}

/** Nouvelle page avec le contenu de la version, juste après l'originale, puis ouverte. */
export async function restoreVersionAsCopy(versionId: string, title: string): Promise<boolean> {
  try {
    const copy = await backend.restoreVersionAsCopy(versionId, title);
    useVersions.getState().closePreview();
    await useWorkspace.getState().refresh([]);
    await useLibrary.getState().load();
    useWorkspace.getState().open(copy.id);
    toast(t('versions.restore.copied'), 'success');
    return true;
  } catch (error) {
    toast(describeError(error), 'error');
    return false;
  }
}
