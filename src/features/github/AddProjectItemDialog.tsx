import { useState } from 'react';
import type { IssueDetail } from '@bestiaire/connectors';
import { Modal } from '@/bestiaire/Modal';
import { describeError, useT } from '@/i18n';
import { githubRead } from '@/lib/github';
import { useGitHubProjects } from '@/store/githubProjects';
import { toast } from '@/store/toasts';
import { parseIssueRef } from './issueRef';

/**
 * Ajout d'une issue au projet ouvert : sa référence `owner/repo#123` ou son adresse. L'issue est
 * lue (pour son identifiant global, gardé hors ligne), puis ajoutée ; sans réseau, l'ajout attend.
 */
export function AddProjectItemDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const t = useT();
  const title = useGitHubProjects((s) => s.board?.project.title ?? '');
  const [reference, setReference] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const close = () => {
    setReference('');
    setError(null);
    onClose();
  };

  const submit = async () => {
    const ref = parseIssueRef(reference);
    if (!ref) return setError(t('editor.github.invalid'));
    setBusy(true);
    try {
      const { account } = useGitHubProjects.getState();
      const read = await githubRead<IssueDetail>('issue', {
        ...(account ? { accountId: account } : {}),
        repo: ref.repo,
        number: ref.number,
      });
      const queued = await useGitHubProjects.getState().add(read.value.issue.id);
      toast(
        queued ? t('github.issues.queued') : t('github.projects.added'),
        queued ? 'info' : 'success',
      );
      close();
    } catch (e) {
      setError(describeError(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      open={open}
      onClose={close}
      title={t('github.projects.addTitle', { project: title })}
      width={480}
      footer={
        <>
          <button className="btn ghost" onClick={close}>
            {t('connectors.cancel')}
          </button>
          <button
            className="btn primary"
            disabled={busy || !reference.trim()}
            onClick={() => void submit()}
          >
            {t('github.projects.add')}
          </button>
        </>
      }
    >
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void submit();
        }}
      >
        <label className="field">
          <span>{t('github.projects.addLabel')}</span>
          <input
            className="input"
            autoFocus
            value={reference}
            placeholder={t('editor.github.placeholder')}
            aria-invalid={error !== null}
            onChange={(e) => {
              setReference(e.target.value);
              setError(null);
            }}
          />
        </label>
        {error && (
          <p className="link-error" role="alert">
            {error}
          </p>
        )}
      </form>
    </Modal>
  );
}
