import { looksLocal } from '@bestiaire/connectors';
import { Switch } from '@/components/ui';
import { useT } from '@/i18n';
import './connectors.css';

/**
 * Option « Serveur du réseau local » d'un site Jira ou Confluence : sans elle, le kit du
 * Bestiaire refuse les adresses locales et privées (protection contre la SSRF). Proposée aussi
 * pour le Cloud : derrière un proxy d'entreprise (Zscaler…), l'adresse publique du site se résout
 * en adresse privée. Choix explicite de l'utilisateur ; une adresse visiblement locale ne fait
 * que le suggérer.
 *
 * Astuce React : le composant ne garde aucun état ; le formulaire parent possède la valeur
 * (`on`) et la change par `onChange`, comme un `@Input` / `@Output` d'Angular.
 */
export function LocalNetworkOption({
  on,
  baseUrl,
  onChange,
}: {
  on: boolean;
  baseUrl: string;
  onChange: (on: boolean) => void;
}) {
  const t = useT();
  return (
    <div className="full connector-option">
      <Switch on={on} label={t('settings.connectors.localNetwork')} onChange={onChange} />
      <span>
        <strong>{t('settings.connectors.localNetwork')}</strong>
        {' — '}
        {t('settings.connectors.localNetworkHint')}
        {!on && looksLocal(baseUrl) && <> {t('settings.connectors.localNetworkSuggested')}</>}
      </span>
    </div>
  );
}
