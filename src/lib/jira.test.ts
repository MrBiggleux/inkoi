import { describe, expect, it } from 'vitest';
import {
  suggestDeployment,
  jiraDate,
  jiraKeyFromUrl,
  jiraReferenceIn,
  parseJiraKey,
  urlBelongsTo,
  useJira,
} from './jira';

describe('références Jira', () => {
  it('clés', () => {
    expect(parseJiraKey(' hhh-1 ')).toBe('HHH-1');
    expect(parseJiraKey('MY_PROJ-7')).toBe('MY_PROJ-7');
    for (const invalid of ['HHH', 'HHH-', '1A-2', 'HHH-1a', 'fichier-1.txt'])
      expect(parseJiraKey(invalid)).toBeNull();
  });

  it('adresses de tickets', () => {
    const key = (u: string) => jiraKeyFromUrl(new URL(u));
    expect(key('https://acme.atlassian.net/browse/PROJ-12')).toBe('PROJ-12');
    expect(
      key('https://acme.atlassian.net/jira/software/projects/PROJ/boards/1?selectedIssue=PROJ-7'),
    ).toBe('PROJ-7');
    expect(key('https://issues.apache.org/jira/browse/hadoop-1')).toBe('HADOOP-1');
    expect(key('https://acme.atlassian.net/jira/your-work')).toBeNull();
    expect(
      urlBelongsTo(
        new URL('https://issues.apache.org/jira/browse/X-1'),
        'https://issues.apache.org/jira',
      ),
    ).toBe(true);
    expect(
      urlBelongsTo(
        new URL('https://issues.apache.org/other/browse/X-1'),
        'https://issues.apache.org/jira',
      ),
    ).toBe(false);
  });

  it('hébergement proposé et dates Jira', () => {
    expect(suggestDeployment('acme.atlassian.net')).toBe('cloud');
    expect(suggestDeployment('https://jira.entreprise.fr')).toBe('server');
    expect(new Date(jiraDate('2015-09-17T06:00:01.025+0000')).toISOString()).toBe(
      '2015-09-17T06:00:01.025Z',
    );
  });

  it('collage reconnu seulement quand Jira est prêt et le site configuré', () => {
    useJira.setState({ enabled: false, sites: [] });
    expect(jiraReferenceIn('PAY-1')).toBeNull();
    useJira.setState({
      enabled: true,
      sites: [
        {
          id: 'a',
          name: 'Acme',
          baseUrl: 'https://acme.atlassian.net',
          deployment: 'cloud',
          auth: { type: 'none' },
        },
      ],
    });
    expect(jiraReferenceIn('pay-1')).toBe('PAY-1');
    expect(jiraReferenceIn('https://acme.atlassian.net/browse/PAY-1')).toBe(
      'https://acme.atlassian.net/browse/PAY-1',
    );
    expect(jiraReferenceIn('https://autre.atlassian.net/browse/PAY-1')).toBeNull();
    expect(jiraReferenceIn('https://acme.atlassian.net/jira/your-work')).toBeNull();
  });
});
