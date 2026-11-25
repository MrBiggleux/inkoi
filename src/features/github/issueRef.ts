import type { GitHubAccount } from '@bestiaire/connectors';
import { hostName, isDotcom, useGitHub } from '@/lib/github';

/** Issue désignée par `owner/repo#n` ou par son adresse. */
export interface IssueRef {
  repo: string;
  number: number;
  /** Hôte de l'adresse (`github.com`, GitHub Enterprise) ; `null` pour `owner/repo#n`. */
  host: string | null;
}

const OWNER = '[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})';
const NAME = '[A-Za-z0-9._-]+';
const SHORT = new RegExp(`^(${OWNER})/(${NAME})#(\\d+)$`);
const PATH = new RegExp(`^/(${OWNER})/(${NAME})/(?:issues|pull)/(\\d+)/?$`);

/**
 * Lit une référence d'issue : `owner/repo#123` ou adresse `https://hôte/owner/repo/issues/123`
 * (ancre et paramètres ignorés ; une adresse de pull request est acceptée, GitHub la sert aussi
 * comme issue). `null` pour tout le reste.
 */
export function parseIssueRef(text: string): IssueRef | null {
  const trimmed = text.trim();
  const short = SHORT.exec(trimmed);
  if (short) return valid(`${short[1]}/${short[2]}`, short[3], null);
  let url: URL;
  try {
    url = new URL(trimmed);
  } catch {
    return null;
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') return null;
  const path = PATH.exec(url.pathname);
  return path ? valid(`${path[1]}/${path[2]}`, path[3], url.host.toLowerCase()) : null;
}

function valid(repo: string, digits: string, host: string | null): IssueRef | null {
  const number = Number(digits);
  if (!Number.isSafeInteger(number) || number < 1) return null;
  if (repo.endsWith('.git')) repo = repo.slice(0, -4);
  return { repo, number, host };
}

/** Forme courte enregistrée dans le bloc : `owner/repo#123`. */
export const formatIssueRef = (ref: Pick<IssueRef, 'repo' | 'number'>) =>
  `${ref.repo}#${ref.number}`;

/** Hôte d'un compte, sans protocole, en minuscules (`github.com` par défaut). */
const accountHost = (account: GitHubAccount) => hostName(account.host.trim()).toLowerCase();

/**
 * Compte qui sert une référence : celui de l'hôte de l'adresse, sinon le premier compte de
 * github.com, sinon le premier compte. `null` si l'adresse vient d'un hôte sans compte.
 */
export function accountFor(
  ref: IssueRef,
  accounts: readonly GitHubAccount[],
): GitHubAccount | null {
  if (ref.host) {
    const dotcom = isDotcom(ref.host);
    return accounts.find((a) => (dotcom ? isDotcom(a.host) : accountHost(a) === ref.host)) ?? null;
  }
  return accounts.find((a) => isDotcom(a.host)) ?? accounts[0] ?? null;
}

/**
 * Texte collé qui désigne une issue d'un compte GitHub configuré : sa référence courte et le
 * compte, sinon `null` (connecteur coupé, aucun compte, hôte inconnu).
 */
export function githubIssueIn(text: string): { reference: string; accountId: string } | null {
  const { enabled, accounts } = useGitHub.getState();
  if (!enabled || !accounts.length) return null;
  const ref = parseIssueRef(text);
  if (!ref) return null;
  const account = accountFor(ref, accounts);
  return account ? { reference: formatIssueRef(ref), accountId: account.id } : null;
}
