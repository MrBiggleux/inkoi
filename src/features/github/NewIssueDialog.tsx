import { useState } from 'react';
import { useAnchor } from '@/components/Popover';
import { Modal } from '@/bestiaire/Modal';
import { describeError, useT } from '@/i18n';
import { useGitHubIssues } from '@/store/githubIssues';
import { toast } from '@/store/toasts';
import { NamePicker } from './NamePicker';

/** Nouvelle issue : titre, description, étiquettes et personnes ; sans réseau, elle attend. */
export function NewIssueDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const t = useT();
  const meta = useGitHubIssues((s) => s.meta);
  const repo = useGitHubIssues((s) => s.repo);
  const [title, setTitle] = useState('');
  const [body, setBody] = useState('');
  const [labels, setLabels] = useState<string[]>([]);
  const [assignees, setAssignees] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const labelsPicker = useAnchor();
  const peoplePicker = useAnchor();

  const reset = () => {
    setTitle('');
    setBody('');
    setLabels([]);
    setAssignees([]);
  };

  const submit = async () => {
    if (!title.trim()) return;
    setBusy(true);
    try {
      const { queued } = await useGitHubIssues
        .getState()
        .create({ title: title.trim(), body, labels, assignees });
      toast(
        queued ? t('github.issues.queued') : t('github.issues.created'),
        queued ? 'info' : 'success',
      );
      reset();
      onClose();
    } catch (e) {
      toast(describeError(e), 'error');
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={t('github.issues.newTitle', { repo: repo ?? '' })}
      width={560}
      footer={
        <>
          <button className="btn ghost" onClick={onClose}>
            {t('connectors.cancel')}
          </button>
          <button
            className="btn primary"
            disabled={busy || !title.trim()}
            onClick={() => void submit()}
          >
            {t('github.issues.create')}
          </button>
        </>
      }
    >
      <form
        className="gh-new"
        onSubmit={(e) => {
          e.preventDefault();
          void submit();
        }}
      >
        <label className="field">
          <span>{t('github.issues.title')}</span>
          <input
            className="input"
            autoFocus
            required
            value={title}
            onChange={(e) => setTitle(e.target.value)}
          />
        </label>
        <label className="field">
          <span>{t('github.issues.body')}</span>
          <textarea
            className="input"
            rows={8}
            placeholder={t('github.issues.bodyPlaceholder')}
            value={body}
            onChange={(e) => setBody(e.target.value)}
          />
        </label>
        <div className="row">
          <button type="button" className="btn small" onClick={labelsPicker.toggle}>
            {t('github.issues.labels')}
            {labels.length > 0 && ` (${labels.length})`}
          </button>
          <button type="button" className="btn small" onClick={peoplePicker.toggle}>
            {t('github.issues.assignees')}
            {assignees.length > 0 && ` (${assignees.length})`}
          </button>
        </div>
      </form>
      {labelsPicker.anchor && (
        <NamePicker
          anchor={labelsPicker.anchor}
          label={t('github.issues.labels')}
          options={(meta?.labels ?? []).map((l) => ({ name: l.name, color: l.color }))}
          value={labels}
          onClose={(next) => {
            labelsPicker.close();
            if (next) setLabels(next);
          }}
        />
      )}
      {peoplePicker.anchor && (
        <NamePicker
          anchor={peoplePicker.anchor}
          label={t('github.issues.assignees')}
          options={(meta?.assignees ?? []).map((a) => ({ name: a.login }))}
          value={assignees}
          onClose={(next) => {
            peoplePicker.close();
            if (next) setAssignees(next);
          }}
        />
      )}
    </Modal>
  );
}
