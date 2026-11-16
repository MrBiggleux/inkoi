import { BookOpen, Bug, CircleCheck, CircleDot, Layers, ListTree, Tag, Zap } from 'lucide-react';
import { useState, type KeyboardEvent } from 'react';
import { jiraDate, type JiraIssue } from '@/lib/jira';
import { relativeTime } from '@/lib/time';
import './jira.css';
import { useLocale, useT } from '@/i18n';

/** Icône et couleur du type de ticket, sans dépendre des images du serveur (souvent protégées). */
function typeStyle(name = ''): { icon: typeof Bug; tone: string } {
  const n = name.toLowerCase();
  if (/bug|anomalie|incident|défaut/.test(n)) return { icon: Bug, tone: 'red' };
  if (/story|récit|histoire/.test(n)) return { icon: BookOpen, tone: 'green' };
  if (/epic|épopée/.test(n)) return { icon: Zap, tone: 'purple' };
  if (/sub|sous/.test(n)) return { icon: ListTree, tone: 'blue' };
  if (/task|tâche/.test(n)) return { icon: CircleCheck, tone: 'blue' };
  return { icon: Layers, tone: 'gray' };
}

const STATUS_TONE: Record<string, string> = { new: 'gray', indeterminate: 'blue', done: 'green' };

/** Avatar de la personne, ou ses initiales si l'image est inaccessible (instance privée). */
export function Avatar({
  name,
  url,
  size = 20,
}: {
  name: string;
  url?: string | null;
  size?: number;
}) {
  const [failed, setFailed] = useState(false);
  const initials = name
    .split(/\s+/)
    .map((w) => w[0])
    .slice(0, 2)
    .join('')
    .toUpperCase();
  return url && !failed ? (
    <img
      className="jira-avatar"
      src={url}
      alt=""
      width={size}
      height={size}
      onError={() => setFailed(true)}
    />
  ) : (
    <span
      className="jira-avatar initials"
      style={{ width: size, height: size, fontSize: size * 0.42 }}
    >
      {initials}
    </span>
  );
}

export function TypeIcon({ name, size = 15 }: { name?: string; size?: number }) {
  const { icon: Icon, tone } = typeStyle(name);
  return (
    <span className={`jira-type tone-${tone}`} title={name}>
      <Icon size={size} />
    </span>
  );
}

export function StatusPill({ status }: { status: JiraIssue['status'] }) {
  if (!status) return null;
  return (
    <span className={`jira-status tone-${STATUS_TONE[status.category] ?? 'gray'}`}>
      <CircleDot size={11} />
      {status.name}
    </span>
  );
}

interface JiraCardProps {
  issue: JiraIssue;
  onOpen: () => void;
  refreshing?: boolean;
  /** Touches autres qu'Entrée (touche Menu, Maj+F10 pour le menu contextuel). */
  onKeyDown?: (e: KeyboardEvent<HTMLDivElement>) => void;
}

/** Carte d'un ticket : type, clé, titre, statut, personne assignée, priorité, mise à jour. */
export function JiraCard({ issue, onOpen, refreshing = false, onKeyDown }: JiraCardProps) {
  const t = useT();
  const locale = useLocale();
  const tone = STATUS_TONE[issue.status?.category ?? ''] ?? 'gray';
  return (
    <div
      className={`jira-card tone-${tone}${refreshing ? ' refreshing' : ''}`}
      role="link"
      tabIndex={0}
      title={t('jira.issue.open', { key: issue.key })}
      onClick={onOpen}
      aria-haspopup="menu"
      onKeyDown={(e) => {
        if (e.key === 'Enter') onOpen();
        else onKeyDown?.(e);
      }}
    >
      <div className="jira-head">
        <TypeIcon name={issue.issueType?.name} />
        <span className="jira-key">{issue.key}</span>
        {issue.project && <span className="jira-project">{issue.project}</span>}
        <span className="spacer" />
        <StatusPill status={issue.status} />
      </div>
      <p className="jira-summary">{issue.summary || t('connectors.untitled')}</p>
      {issue.description && <p className="jira-description">{issue.description}</p>}
      <div className="jira-meta">
        {issue.assignee ? (
          <span className="jira-person">
            <Avatar name={issue.assignee.name} url={issue.assignee.avatarUrl} />
            {issue.assignee.name}
          </span>
        ) : (
          <span className="faint">{t('jira.issue.unassigned')}</span>
        )}
        {issue.priority && (
          <span>{t('jira.issue.priority', { priority: issue.priority.name.toLowerCase() })}</span>
        )}
        {issue.dueDate && (
          <span>
            {t('jira.issue.due', {
              date: new Date(issue.dueDate).toLocaleDateString(locale, {
                day: 'numeric',
                month: 'short',
              }),
            })}
          </span>
        )}
        {issue.updated && (
          <span>{t('jira.issue.updated', { when: relativeTime(jiraDate(issue.updated)) })}</span>
        )}
        {issue.labels.length > 0 && (
          <span className="jira-labels">
            <Tag size={11} />
            {issue.labels.slice(0, 3).join(', ')}
          </span>
        )}
        <span className="spacer" />
        <span className="jira-site">{issue.siteName}</span>
      </div>
    </div>
  );
}
