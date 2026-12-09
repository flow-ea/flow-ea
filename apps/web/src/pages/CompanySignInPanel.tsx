import { isAdministrator, type Role } from '@flow-ea/shared';
import { useQuery } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { api } from '../api';
import { Modal } from '../components/Modal';
import { ErrorMessage, Field, Panel, useAction } from '../components/ui';
import { tr } from '../i18n';
import { roleLabel } from '../labels';
import { useSession } from '../session';

interface SsoSettings { connected: boolean; name: string | null; joinRole: Role | null; domains: string[]; suggestions: string[] }
interface Affected { id: string; email: string; name: string; roles: Role[]; lastSignIn: 'password' | 'sso' | null }

const parseDomains = (text: string) => text.split(/[\s,;]+/).map((d) => d.trim().toLowerCase()).filter(Boolean);

/**
 * Who joins through the company's identity provider, and which email domains must sign in through it
 * (15.15, 15.16). Shown to Administrators. Connecting the provider itself is done in Keycloak.
 */
export function CompanySignInPanel() {
  const { O } = useSession();
  const url = `${O}/sso`;
  const { data } = useQuery({ queryKey: ['sso', O], queryFn: () => api.get<SsoSettings>(url) });
  const [joinRole, setJoinRole] = useState<Role | ''>('');
  const [domains, setDomains] = useState('');
  const [affected, setAffected] = useState<Affected[] | null>(null);
  const [saved, setSaved] = useState(false);
  const a = useAction();
  useEffect(() => {
    if (!data) return;
    setJoinRole(data.joinRole ?? '');
    setDomains(data.domains.join(', '));
  }, [data]);
  if (!data) return null;
  if (!data.connected) {
    return (
      <Panel title={tr('Company sign-in')}>
        <p className="muted">{tr('No company sign-in is connected. Whoever runs Flow can connect your company\'s identity provider, such as Entra ID, Okta or Google, so that people sign in with their company accounts.')}</p>
      </Panel>
    );
  }
  const company = data.name ?? '';
  const body = () => ({ joinRole: joinRole || null, domains: parseDomains(domains) });
  const save = () => void a.run(async () => {
    await api.put(url, body());
    setAffected(null);
    setSaved(true);
  });
  // Before saving domains, show whom they would move to the company's sign-in (15.16).
  const check = () => void a.run(async () => {
    setSaved(false);
    const next = body().domains;
    const added = next.filter((d) => !data.domains.includes(d));
    const who = added.length ? await api.post<Affected[]>(`${url}/impact`, { domains: added }) : [];
    if (who.length) setAffected(who);
    else {
      await api.put(url, body());
      setSaved(true);
    }
  });
  const addSuggestion = (d: string) => setDomains((text) => [...parseDomains(text), d].join(', '));

  return (
    <Panel title={tr('Company sign-in')}>
      <p>{tr('People can sign in with {{company}} on the sign-in page, beside their password.', { company })}</p>
      <form onSubmit={(e) => { e.preventDefault(); check(); }}>
        <Field label={tr('People signing in through {{company}} who are not members yet', { company })}>
          <select value={joinRole} onChange={(e) => setJoinRole(e.target.value as Role | '')}>
            <option value="">{tr('Do not join: add them yourself')}</option>
            <option value="viewer">{tr('Join as {{role}}', { role: roleLabel('viewer') })}</option>
            <option value="architect">{tr('Join as {{role}}', { role: roleLabel('architect') })}</option>
          </select>
        </Field>
        <Field
          label={tr('Company email domains')}
          hint={tr('People with addresses at these domains must sign in through {{company}}, except Administrators. Separate domains with commas.', { company })}
          error={a.fields.find((f) => f.field.startsWith('domains'))?.message}
        >
          <input value={domains} placeholder={tr('example.com')} autoComplete="off" onChange={(e) => { setDomains(e.target.value); setSaved(false); }} />
        </Field>
        {data.suggestions.length > 0 && (
          <p className="row">
            <span className="muted">{tr('Signed in through {{company}}:', { company })}</span>
            {data.suggestions.filter((d) => !parseDomains(domains).includes(d)).map((d) => (
              <button type="button" key={d} onClick={() => addSuggestion(d)}>{tr('Add {{domain}}', { domain: d })}</button>
            ))}
          </p>
        )}
        <ErrorMessage error={a.error} />
        <button className="primary" disabled={a.busy}>{tr('Save company sign-in')}</button>
        {saved && <p className="notice" role="status">{tr('Saved.')}</p>}
      </form>
      {affected && (
        <Modal title={tr('Require {{company}} for these domains?', { company })} onClose={() => setAffected(null)}>
          <p>{tr('These members last signed in with a password, or have not signed in yet. From now on they must sign in through {{company}}.', { company })}</p>
          <ul>
            {affected.map((m) => (
              <li key={m.id}>
                {m.name} ({m.email}){isAdministrator(m.roles) && <> · {tr('an Administrator, who may still use a password')}</>}
              </li>
            ))}
          </ul>
          <ErrorMessage error={a.error} />
          <div className="row">
            <button className="primary" disabled={a.busy} onClick={save}>{tr('Require {{company}}', { company })}</button>
            <button onClick={() => setAffected(null)}>{tr('Cancel')}</button>
          </div>
        </Modal>
      )}
    </Panel>
  );
}

/** How a member last signed in, for the Members list (15.16). */
export function signInLabel(lastSignIn: 'password' | 'sso' | null, company: string | undefined): string {
  if (lastSignIn === 'sso') return company ?? tr('Company');
  if (lastSignIn === 'password') return tr('Password');
  return '';
}
