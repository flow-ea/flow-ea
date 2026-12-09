import { ROLES, type Role } from '@flow-ea/shared';
import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { api } from '../api';
import { Modal } from '../components/Modal';
import { CopyButton, ErrorMessage, Field, Panel, useAction } from '../components/ui';
import { tr } from '../i18n';
import { roleLabel, rolesLabel } from '../labels';
import { useSession, type Member } from '../session';
import { CompanySignInPanel, signInLabel } from './CompanySignInPanel';

/** A one-time password, shown once (15.11, 15.13). Flow cannot show it again once this closes. */
function OneTimePasswordDialog({ name, email, password, onClose }: { name: string; email: string; password: string; onClose: () => void }) {
  return (
    <Modal title={tr('One-time password for {{email}}', { email })} onClose={onClose}>
      <p>{tr('Added as {{name}}.', { name })}</p>
      <p>{tr('Give this password to them yourself, in a way only they will see. They sign in with their email address and it, then choose their own password.')}</p>
      <p className="one-time-password">
        <code data-testid="one-time-password">{password}</code>
        <CopyButton text={password} label={tr('Copy')} />
      </p>
      <p className="notice" role="status">{tr('It will not be shown again. If it is lost, give them a new one.')}</p>
      <div className="row">
        <button className="primary" onClick={onClose}>{tr('Done')}</button>
      </div>
    </Modal>
  );
}

/** Asks before replacing a member's password (15.13) or removing them (15.17). */
function ConfirmDialog({ member, kind, onClose, onShowPassword }: {
  member: Member; kind: 'password' | 'remove'; onClose: () => void; onShowPassword: (password: string) => void;
}) {
  const { O, companySignIn } = useSession();
  const a = useAction();
  const [notice, setNotice] = useState<string | null>(null);
  const confirm = () => void a.run(async () => {
    if (kind === 'password') {
      const { oneTimePassword } = await api.post<{ oneTimePassword: string }>(`${O}/members/${member.id}/password`);
      onShowPassword(oneTimePassword);
      return;
    }
    const { accountDisabled } = await api.del<{ accountDisabled: boolean }>(`${O}/members/${member.id}`);
    // The membership is gone either way. An account still enabled only matters if it should not be.
    if (accountDisabled) onClose();
    // With their account enabled, a company sign-in would let them join again (15.15).
    else if (member.lastSignIn === 'sso') setNotice(tr('{{name}} has been removed, but their account is still enabled, so they will join again when they next sign in through {{company}}. Remove them there too.', { name: member.name, company: companySignIn?.name ?? tr('your company') }));
    else setNotice(tr('{{name}} has been removed. Their account is still enabled, either because another organisation has them or because the sign-in service could not be reached.', { name: member.name }));
  });
  if (notice) {
    return (
      <Modal title={tr('Removed {{name}}', { name: member.name })} onClose={onClose}>
        <p className="notice" role="status">{notice}</p>
        <div className="row"><button onClick={onClose}>{tr('Close')}</button></div>
      </Modal>
    );
  }
  return kind === 'password' ? (
    <Modal title={tr('Give {{name}} a new one-time password?', { name: member.name })} onClose={onClose}>
      <p>{tr('Their current password stops working at once, and they must choose a new one when they next sign in.')}</p>
      <ErrorMessage error={a.error} />
      <div className="row">
        <button className="primary" disabled={a.busy} onClick={confirm}>{tr('Give a new one-time password')}</button>
        <button onClick={onClose}>{tr('Cancel')}</button>
      </div>
    </Modal>
  ) : (
    <Modal title={tr('Remove {{name}}?', { name: member.name })} onClose={onClose}>
      <p>{tr('They lose access at once, including anything they have open, and their connections to sources end. Their account is disabled, so they can no longer sign in. What they made stays.')}</p>
      {member.lastSignIn === 'sso' && <p className="notice">{tr('They sign in through {{company}}. Remove them there too, so that the company knows they have left.', { company: companySignIn?.name ?? tr('your company') })}</p>}
      <ErrorMessage error={a.error} />
      <div className="row">
        <button className="danger" disabled={a.busy} onClick={confirm}>{tr('Remove member')}</button>
        <button onClick={onClose}>{tr('Cancel')}</button>
      </div>
    </Modal>
  );
}

/** The roles someone holds (10.8): any together, and always at least one, so the last one ticked cannot be unticked. */
function RoleChecks({ legend, hideLegend, value, disabled, onChange }: { legend: string; hideLegend?: boolean; value: Role[]; disabled?: boolean; onChange: (roles: Role[]) => void }) {
  return (
    <fieldset className="role-checks">
      <legend className={hideLegend ? 'sr-only' : 'field-label'}>{legend}</legend>
      {ROLES.map((r) => (
        <label key={r} className="check">
          <input type="checkbox" checked={value.includes(r)} disabled={disabled || (value.length === 1 && value.includes(r))}
            onChange={(e) => onChange(ROLES.filter((x) => (x === r ? e.target.checked : value.includes(x))))} /> {roleLabel(r)}
        </label>
      ))}
    </fieldset>
  );
}

/**
 * Everyone in the organisation and their roles (10.8). Administrators add people, who get a one-time
 * password unless they have signed in before (15.11), give new ones (15.13) and remove people (15.17).
 */
export function MembersPanel({ isAdmin }: { isAdmin: boolean }) {
  const { O, userId, companySignIn } = useSession();
  const members = useQuery({ queryKey: ['members', O], queryFn: () => api.get<Member[]>(`${O}/members`) });
  const [email, setEmail] = useState('');
  const [firstName, setFirstName] = useState('');
  const [lastName, setLastName] = useState('');
  const [roles, setRoles] = useState<Role[]>(['architect']);
  const [shown, setShown] = useState<{ name: string; email: string; password: string } | null>(null);
  const [addedNotice, setAddedNotice] = useState<string | null>(null);
  const [confirming, setConfirming] = useState<{ member: Member; kind: 'password' | 'remove' } | null>(null);
  const add = useAction();
  const change = useAction();
  const fieldError = (name: string) => add.fields.find((f) => f.field === name)?.message;

  const submit = () => void add.run(async () => {
    const added = await api.post<Member & { oneTimePassword?: string }>(`${O}/members`, {
      email, roles, ...(firstName.trim() ? { firstName } : {}), ...(lastName.trim() ? { lastName } : {}),
    });
    setAddedNotice(null);
    if (added.oneTimePassword) setShown({ name: added.name, email: added.email, password: added.oneTimePassword });
    else if (added.companyOnly) setAddedNotice(tr('Added {{name}}, who signs in with {{company}} and needs no password.', { name: added.name, company: companySignIn?.name ?? tr('your company') }));
    else setAddedNotice(tr('Added {{name}}, who signs in as before.', { name: added.name }));
    setEmail(''); setFirstName(''); setLastName('');
  });

  return (
    <>
    <Panel title={tr('Members')}>
      <table>
        <thead><tr><th>{tr('Name')}</th><th>{tr('Email')}</th><th>{tr('Roles')}</th>{companySignIn && <th>{tr('Signs in with')}</th>}{isAdmin && <th><span className="sr-only">{tr('Actions')}</span></th>}</tr></thead>
        <tbody>
          {members.data?.map((m) => (
            <tr key={m.id}>
              <td>{m.name}{!m.signedIn && <> <span className="muted">{tr('(not signed in yet)')}</span></>}</td>
              <td>{m.email}</td>
              <td>
                {isAdmin ? (
                  <RoleChecks legend={tr('Roles for {{name}}', { name: m.name })} hideLegend value={m.roles} disabled={change.busy}
                    onChange={(roles) => void change.run(() => api.patch(`${O}/members/${m.id}`, { roles }))} />
                ) : rolesLabel(m.roles)}
              </td>
              {companySignIn && <td>{signInLabel(m.lastSignIn ?? null, companySignIn.name)}</td>}
              {isAdmin && (
                <td className="row">
                  {!m.companyOnly && <button onClick={() => setConfirming({ member: m, kind: 'password' })}>{tr('New one-time password')}</button>}
                  {m.id !== userId && <button className="danger" onClick={() => setConfirming({ member: m, kind: 'remove' })}>{tr('Remove')}</button>}
                </td>
              )}
            </tr>
          ))}
        </tbody>
      </table>
      <ErrorMessage error={change.error} />
      {isAdmin && (
        <form className="row" autoComplete="off" data-form-type="other" onSubmit={(e) => { e.preventDefault(); submit(); }}>
          {/* Browsers and password managers fill fields named like these with the signed-in Administrator's own
              details, ignoring autocomplete="off", so the fields carry no name-like attributes and ask them to stay out. */}
          <Field label={tr('Email')} error={fieldError('email')}><input type="email" name="flow-ea-member-address" value={email} required autoComplete="off" data-1p-ignore="" data-lpignore="true" data-bwignore="true" data-form-type="other" onChange={(e) => setEmail(e.target.value)} /></Field>
          <Field label={tr('First name')} error={fieldError('firstName')}><input name="flow-ea-member-a" value={firstName} autoComplete="off" data-1p-ignore="" data-lpignore="true" data-bwignore="true" data-form-type="other" onChange={(e) => setFirstName(e.target.value)} /></Field>
          <Field label={tr('Last name')} error={fieldError('lastName')}><input name="flow-ea-member-b" value={lastName} autoComplete="off" data-1p-ignore="" data-lpignore="true" data-bwignore="true" data-form-type="other" onChange={(e) => setLastName(e.target.value)} /></Field>
          <RoleChecks legend={tr('Roles')} value={roles} onChange={setRoles} />
          <button disabled={add.busy}>{tr('Add member')}</button>
        </form>
      )}
      {isAdmin && <p className="hint">{tr('Someone can hold several roles and may do whatever any of them allows. Governance adds the Governance pages, where its holders run AI checks and apply or delete what they find.')}</p>}
      {isAdmin && <p className="hint">{tr('Someone who has not signed in before gets a one-time password for you to pass on. Their names are needed only if they have no account yet. To correct the names of someone who has not signed in, remove them and add them again.')}</p>}
      {isAdmin && companySignIn && <p className="hint">{tr('Someone at one of the company email domains below gets no password: they sign in with {{company}}.', { company: companySignIn.name })}</p>}
      <ErrorMessage error={add.error} />
      {addedNotice && <p className="notice" role="status">{addedNotice}</p>}
      {shown && <OneTimePasswordDialog name={shown.name} email={shown.email} password={shown.password} onClose={() => setShown(null)} />}
      {confirming && (
        <ConfirmDialog
          member={confirming.member} kind={confirming.kind} onClose={() => setConfirming(null)}
          onShowPassword={(password) => { setShown({ name: confirming.member.name, email: confirming.member.email, password }); setConfirming(null); }}
        />
      )}
    </Panel>
    {isAdmin && <CompanySignInPanel />}
    </>
  );
}
