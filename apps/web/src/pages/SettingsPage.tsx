import { ACCESS, hasAccess, isAdministrator, ANNOUNCEMENT_MAX_LENGTH, LINE_SHAPES, RESET_SIGN_IN_SECONDS, usesLeanix, type DiagramSettings, type LeanixSettings, type Metamodel } from '@flow-ea/shared';
import { useQuery } from '@tanstack/react-query';
import { useEffect, useRef, useState } from 'react';
import { api } from '../api';
import { keycloak } from '../auth';
import { Modal } from '../components/Modal';
import { AnnouncementDialog, markAnnouncementSeen, useAnnouncement, type Announcement } from '../components/Announcement';
import { MarkdownField } from '../components/MarkdownField';
import { ErrorMessage, Field, Panel, useAction } from '../components/ui';
import { useDomains } from '../components/ObjectFields';
import { useSession, type Workspace } from '../session';
import { formatNumber, tr } from '../i18n';
import { Trans } from 'react-i18next';
import { lineShapeLabel } from '../labels';

/**
 * Makes one workspace Live, and creates or chooses the workspace it is edited in (8.8). With
 * editingOnly, the workspace is already Live and only needs a new editing workspace (8.11). If both
 * hold content, the Administrator chooses which to discard and types its name.
 */
function MakeLiveDialog({ workspace, editingOnly = false, onClose }: { workspace: Workspace; editingOnly?: boolean; onClose: () => void }) {
  const { O, workspaces } = useSession();
  const others = workspaces.filter((w) => w.id !== workspace.id);
  const [mode, setMode] = useState<'new' | 'existing'>('new');
  const [name, setName] = useState(`${workspace.name} changes`);
  const [existingId, setExistingId] = useState(others[0]?.id ?? '');
  const [discard, setDiscard] = useState<'live' | 'editing' | null>(null);
  const [typed, setTyped] = useState('');
  const chosen = mode === 'existing' ? others.find((w) => w.id === existingId) : undefined;
  const clash = !workspace.empty && !!chosen && !chosen.empty;
  const discarded = !clash ? undefined : discard === 'live' ? workspace : discard === 'editing' ? chosen : undefined;
  const ready = !clash || (!!discarded && typed.trim() === discarded.name.trim());
  const a = useAction();
  const submit = () => void a.run(async () => {
    const editing = mode === 'new' ? { name } : { workspaceId: existingId };
    const body = { editing, ...(clash && discard ? { discard, confirmName: typed } : {}) };
    if (editingOnly) await api.put(`${O}/live/editing`, body);
    else await api.put(`${O}/live`, { liveWorkspaceId: workspace.id, ...body });
    onClose();
  });
  return (
    <Modal title={editingOnly ? tr('Choose where {{name}} is edited', { name: workspace.name }) : tr('Make {{name}} Live', { name: workspace.name })} onClose={onClose}>
      <p>
        {editingOnly
          ? tr('Initiatives are made and promoted in the workspace where {{name}} is edited.', { name: workspace.name })
          : tr('{{name}} will then change only when an initiative is promoted, and nobody can change it directly. Other workspaces stay as they are.', { name: workspace.name })}
      </p>
      <form onSubmit={(e) => { e.preventDefault(); if (ready) submit(); }}>
        <fieldset className="choices">
          <legend>{tr('Edit it in')}</legend>
          <div className="row">
            <label><input type="radio" name="editing" checked={mode === 'new'} onChange={() => setMode('new')} /> {tr('A new workspace')}</label>
            {mode === 'new' && <Field label={tr('Named')}><input value={name} onChange={(e) => setName(e.target.value)} required autoFocus /></Field>}
          </div>
          {others.length > 0 && (
            <div className="row">
              <label><input type="radio" name="editing" checked={mode === 'existing'} onChange={() => setMode('existing')} /> {tr('An existing workspace')}</label>
              {mode === 'existing' && (
                <Field label={tr('Workspace')}>
                  <select value={existingId} onChange={(e) => { setExistingId(e.target.value); setDiscard(null); setTyped(''); }}>
                    {others.map((w) => <option key={w.id} value={w.id}>{w.empty ? tr('{{name}} (empty)', { name: w.name }) : w.name}</option>)}
                  </select>
                </Field>
              )}
            </div>
          )}
        </fieldset>
        {!clash && (workspace.empty
          ? chosen && !chosen.empty && <p>{tr('{{live}} is empty, so {{editing}} is kept as it is, and everything in it is new to Live until an initiative promotes it.', { live: workspace.name, editing: chosen.name })}</p>
          : <p>{tr('What {{live}} holds is copied into the workspace where it is edited, each copy matched to its original.', { live: workspace.name })}</p>)}
        {clash && (
          <>
            <p className="notice" role="alert">{tr('{{live}} and {{editing}} both hold content. Choose which to discard. This cannot be undone.', { live: workspace.name, editing: chosen.name })}</p>
            <fieldset className="choices">
              <legend>{tr('Discard')}</legend>
              <label><input type="radio" name="discard" checked={discard === 'live'} onChange={() => { setDiscard('live'); setTyped(''); }} /> {tr('What {{live}} holds, keeping {{editing}} as it is. Everything in {{editing}} is then new to Live until an initiative promotes it.', { live: workspace.name, editing: chosen.name })}</label>
              <label><input type="radio" name="discard" checked={discard === 'editing'} onChange={() => { setDiscard('editing'); setTyped(''); }} /> {tr('What {{editing}} holds, replacing it with a copy of {{live}}.', { live: workspace.name, editing: chosen.name })}</label>
            </fieldset>
            {discarded && (
              <Field label={tr('Type {{name}} to confirm', { name: discarded.name })} error={a.fields.find((f) => f.field === 'confirmName')?.message}>
                <input value={typed} onChange={(e) => setTyped(e.target.value)} autoComplete="off" />
              </Field>
            )}
          </>
        )}
        <ErrorMessage error={a.error} />
        <div className="row">
          <button className={clash ? 'danger' : 'primary'} disabled={a.busy || !ready}>{a.busy ? tr('Copying') : editingOnly ? tr('Choose') : tr('Make Live')}</button>
          <button type="button" onClick={onClose}>{tr('Cancel')}</button>
        </div>
      </form>
    </Modal>
  );
}

/**
 * Deletes a workspace for good (8.10). One holding anything warns what goes and needs its name
 * typed. Deleting where Live is edited also says that Live then needs another (8.11).
 */
function DeleteWorkspaceDialog({ workspace, onClose }: { workspace: Workspace; onClose: () => void }) {
  const { O } = useSession();
  const [typed, setTyped] = useState('');
  const a = useAction();
  const holds = !workspace.empty;
  const confirmed = !holds || typed.trim() === workspace.name.trim();
  const submit = () => void a.run(async () => {
    await api.del(`${O}/workspaces/${workspace.id}`, holds ? { confirmName: typed } : undefined);
    onClose();
  });
  return (
    <Modal title={tr('Delete {{name}}?', { name: workspace.name })} onClose={onClose}>
      {holds
        ? <p className="notice" role="alert">{tr('{{name}} holds a model, diagrams or archived items. Deleting it deletes all of them, with its archive, history and share links, and cannot be undone.', { name: workspace.name })}</p>
        : <p>{tr('{{name}} is empty. Deleting it cannot be undone.', { name: workspace.name })}</p>}
      {workspace.editing && (
        <p>{tr('Live is edited here, so its initiatives and every change not yet promoted are lost, and nobody can change Live until you choose another workspace to edit it in.')}</p>
      )}
      <form onSubmit={(e) => { e.preventDefault(); if (confirmed) submit(); }}>
        {holds && (
          <Field label={tr('Type {{name}} to confirm', { name: workspace.name })} error={a.fields.find((f) => f.field === 'confirmName')?.message}>
            <input value={typed} onChange={(e) => setTyped(e.target.value)} autoComplete="off" autoFocus />
          </Field>
        )}
        <ErrorMessage error={a.error} />
        <div className="row">
          <button className="danger" disabled={a.busy || !confirmed}>{a.busy ? tr('Deleting') : tr('Delete workspace')}</button>
          <button type="button" onClick={onClose}>{tr('Cancel')}</button>
        </div>
      </form>
    </Modal>
  );
}

/** Renames a workspace, Live and the editing workspace included (8.12). */
function RenameDialog({ workspace, onClose }: { workspace: Workspace; onClose: () => void }) {
  const { O } = useSession();
  const [name, setName] = useState(workspace.name);
  const a = useAction();
  return (
    <Modal title={tr('Rename {{name}}', { name: workspace.name })} onClose={onClose}>
      <form onSubmit={(e) => { e.preventDefault(); void a.run(async () => { await api.patch(`${O}/workspaces/${workspace.id}`, { name }); onClose(); }); }}>
        <Field label={tr('Name')} error={a.fields.find((f) => f.field === 'name')?.message}>
          <input value={name} onChange={(e) => setName(e.target.value)} required autoFocus />
        </Field>
        <ErrorMessage error={a.error} />
        <div className="row">
          <button className="primary" disabled={a.busy || !name.trim()}>{a.busy ? tr('Saving') : tr('Rename')}</button>
          <button type="button" onClick={onClose}>{tr('Cancel')}</button>
        </div>
      </form>
    </Modal>
  );
}

/** Duplicates a workspace, with its model and diagrams but not its archive (8.5). */
function CopyDialog({ workspace, onClose }: { workspace: Workspace; onClose: () => void }) {
  const { O } = useSession();
  const [name, setName] = useState(`${workspace.name} copy`);
  const a = useAction();
  return (
    <Modal title={tr('Copy {{name}}', { name: workspace.name })} onClose={onClose}>
      <p>{tr('The copy holds the same model and diagrams, but not the archive, and is not linked to {{name}}.', { name: workspace.name })}</p>
      <form onSubmit={(e) => { e.preventDefault(); void a.run(async () => { await api.post(`${O}/workspaces/${workspace.id}/copy`, { name }); onClose(); }); }}>
        <Field label={tr('Name of the copy')}><input value={name} onChange={(e) => setName(e.target.value)} required autoFocus /></Field>
        <ErrorMessage error={a.error} />
        <div className="row">
          <button className="primary" disabled={a.busy}>{a.busy ? tr('Copying') : tr('Copy')}</button>
          <button type="button" onClick={onClose}>{tr('Cancel')}</button>
        </div>
      </form>
    </Modal>
  );
}

/**
 * The organisation's workspaces, with which is Live and where it is edited (8.2, 8.5, 8.8). Live is a
 * role a workspace takes, so it is set from its row rather than a form of its own.
 */
function Workspaces({ isAdmin }: { isAdmin: boolean }) {
  const { O, workspaces } = useSession();
  const live = workspaces.find((w) => w.live);
  const editing = workspaces.find((w) => w.editing);
  const [dialog, setDialog] = useState<{ kind: 'live' | 'editing' | 'copy' | 'rename' | 'unmark' | 'delete'; workspace: Workspace } | null>(null);
  const [workspaceName, setWorkspaceName] = useState('');
  const create = useAction();
  const unmark = useAction();
  const close = () => setDialog(null);
  return (
    <Panel title={tr('Workspaces')}>
      {live && editing && (
        <p>
          <Trans i18nKey="<strong>{{live}}</strong> is Live, edited in <strong>{{editing}}</strong>. It changes only when an initiative is promoted." values={{ live: live.name, editing: editing.name }} components={{ strong: <strong /> }} />
        </p>
      )}
      {live && !editing && (
        <p className="notice" role="status">
          <Trans i18nKey="<strong>{{live}}</strong> is Live but has no workspace to edit it in, so nobody can change it. Choose one to carry on." values={{ live: live.name }} components={{ strong: <strong /> }} />
        </p>
      )}
      {!live && isAdmin && workspaces.length > 1 && (
        <p className="muted">{tr('Make a workspace Live to govern change to it: it then changes only when initiatives are promoted from the workspace it is edited in.')}</p>
      )}
      <table>
        <thead><tr><th>{tr('Name')}</th><th>{tr('Role')}</th>{isAdmin && <th><span className="sr-only">{tr('Actions')}</span></th>}</tr></thead>
        <tbody>
          {workspaces.map((w) => (
            <tr key={w.id}>
              <td>{w.name}</td>
              <td>{w.live ? tr('Live') : w.editing ? tr('Where Live is edited') : <span className="muted">—</span>}</td>
              {isAdmin && (
                <td>
                  <div className="row">
                    <button aria-label={tr('Rename {{name}}', { name: w.name })} onClick={() => setDialog({ kind: 'rename', workspace: w })}>{tr('Rename…')}</button>
                    <button aria-label={tr('Copy {{name}}', { name: w.name })} onClick={() => setDialog({ kind: 'copy', workspace: w })}>{tr('Copy')}</button>
                    {!live && <button aria-label={tr('Make {{name}} Live', { name: w.name })} onClick={() => setDialog({ kind: 'live', workspace: w })}>{tr('Make Live…')}</button>}
                    {w.live && !editing && <button onClick={() => setDialog({ kind: 'editing', workspace: w })}>{tr('Choose where it is edited…')}</button>}
                    {w.live && <button onClick={() => { unmark.clear(); setDialog({ kind: 'unmark', workspace: w }); }}>{tr('Stop treating as Live')}</button>}
                    {!w.live && <button className="danger" aria-label={tr('Delete {{name}}', { name: w.name })} onClick={() => setDialog({ kind: 'delete', workspace: w })}>{tr('Delete…')}</button>}
                  </div>
                </td>
              )}
            </tr>
          ))}
        </tbody>
      </table>
      {isAdmin && (
        <form className="row" onSubmit={(e) => { e.preventDefault(); void create.run(async () => { await api.post(`${O}/workspaces`, { name: workspaceName }); setWorkspaceName(''); }); }}>
          <Field label={tr('New workspace')}><input value={workspaceName} onChange={(e) => setWorkspaceName(e.target.value)} /></Field>
          <button disabled={create.busy}>{tr('Create workspace')}</button>
        </form>
      )}
      <ErrorMessage error={create.error} />
      {dialog?.kind === 'live' && <MakeLiveDialog workspace={dialog.workspace} onClose={close} />}
      {dialog?.kind === 'editing' && <MakeLiveDialog workspace={dialog.workspace} editingOnly onClose={close} />}
      {dialog?.kind === 'rename' && <RenameDialog workspace={dialog.workspace} onClose={close} />}
      {dialog?.kind === 'copy' && <CopyDialog workspace={dialog.workspace} onClose={close} />}
      {dialog?.kind === 'delete' && <DeleteWorkspaceDialog workspace={dialog.workspace} onClose={close} />}
      {dialog?.kind === 'unmark' && (
        <Modal title={tr('Stop treating {{name}} as Live?', { name: dialog.workspace.name })} onClose={close}>
          <p>
            {editing
              ? tr('{{live}} will become an ordinary workspace that anyone with access can change, and {{editing}} an ordinary one too. Nothing in either workspace is deleted.', { live: dialog.workspace.name, editing: editing.name })
              : tr('{{live}} will become an ordinary workspace that anyone with access can change. Nothing in it is deleted.', { live: dialog.workspace.name })}
          </p>
          <ErrorMessage error={unmark.error} />
          <div className="row">
            <button className="danger" disabled={unmark.busy} onClick={() => void unmark.run(async () => { await api.del(`${O}/live`); close(); })}>{tr('Unmark Live')}</button>
            <button onClick={close}>{tr('Cancel')}</button>
          </div>
        </Modal>
      )}
    </Panel>
  );
}

const RESET_CONFIRMED = 'flow-ea.reset-password-entered';

/**
 * Empties the organisation (15.5). Passwords belong to the identity provider, so the person goes
 * there to enter theirs, and the API checks how recently they did. The marker makes this page ask
 * every time, even for someone who happens to have signed in a moment ago.
 */
function ResetOrganisation() {
  const { O, org } = useSession();
  const [name, setName] = useState('');
  const [done, setDone] = useState(false);
  const a = useAction();
  const panel = useRef<HTMLDivElement>(null);
  const signedInAt = keycloak.tokenParsed?.auth_time ?? 0;
  const passwordEntered = sessionStorage.getItem(RESET_CONFIRMED) === org.id && Date.now() / 1000 - signedInAt < RESET_SIGN_IN_SECONDS;
  useEffect(() => { if (passwordEntered) panel.current?.scrollIntoView({ block: 'center' }); }, [passwordEntered]);
  const enterPassword = () => {
    sessionStorage.setItem(RESET_CONFIRMED, org.id);
    void keycloak.login({ prompt: 'login', redirectUri: `${window.location.origin}/settings` });
  };
  const reset = async () => {
    if (await a.run(() => api.post(`${O}/reset`, { confirmName: name }))) {
      sessionStorage.removeItem(RESET_CONFIRMED);
      setName('');
      setDone(true);
    }
  };
  return (
    <div ref={panel}>
      <Panel title={tr('Reset {{name}}', { name: org.name })}>
        {done && <p className="notice" role="status">{tr('{{name}} has been reset to empty. Its members remain. Create a workspace above to start again.', { name: org.name })}</p>}
        <p>{tr('This permanently deletes everything in this organisation, for everyone: all workspaces, objects, relationships and diagrams, the archive, the metamodel, and the history. Only the organisation and its members remain. It cannot be undone, except from a backup made beforehand.')}</p>
        {!passwordEntered && <button className="danger" onClick={enterPassword}>{tr('Enter your password to continue')}</button>}
        {passwordEntered && (
          <form className="row" onSubmit={(e) => { e.preventDefault(); void reset(); }}>
            <Field label={tr('Type {{name}} to confirm', { name: org.name })} error={a.fields.find((f) => f.field === 'confirmName')?.message}>
              <input value={name} autoComplete="off" onChange={(e) => setName(e.target.value)} />
            </Field>
            <button className="danger" disabled={a.busy || name.trim() !== org.name.trim()}>{tr('Delete everything')}</button>
            <button type="button" onClick={() => { sessionStorage.removeItem(RESET_CONFIRMED); setName(''); a.clear(); setDone(false); window.location.reload(); }}>{tr('Cancel')}</button>
          </form>
        )}
        <ErrorMessage error={a.error} />
      </Panel>
    </div>
  );
}

/** Partitions a large model (8.3). Objects can still be used across domains. */
function Domains() {
  const { W, org, workspace , canWrite: canWriteHere } = useSession();
  const canWrite = canWriteHere;
  const { data } = useDomains();
  const [name, setName] = useState('');
  const a = useAction();
  if (!workspace) return null;
  return (
    <Panel title={tr('Domains in {{name}}', { name: workspace.name })}>
      <table>
        <thead><tr><th>{tr('Domain')}</th><th>{tr('Objects')}</th><th>{tr('Diagrams')}</th>{canWrite && <th><span className="sr-only">{tr('Actions')}</span></th>}</tr></thead>
        <tbody>
          {data?.map((d) => (
            <tr key={d.id}>
              <td>{d.name}</td><td>{formatNumber(d.objects)}</td><td>{formatNumber(d.diagrams)}</td>
              {canWrite && <td><button onClick={() => void a.run(() => api.del(`${W}/domains/${d.id}`))}>{tr('Delete')}</button></td>}
            </tr>
          ))}
          {data?.length === 0 && <tr><td colSpan={4} className="muted">{tr('No domains yet. A large model is easier to filter once it is split into them.')}</td></tr>}
        </tbody>
      </table>
      {canWrite && (
        <form className="row" onSubmit={(e) => { e.preventDefault(); void a.run(async () => { await api.post(`${W}/domains`, { name }); setName(''); }); }}>
          <Field label={tr('New domain')}><input value={name} onChange={(e) => setName(e.target.value)} /></Field>
          <button disabled={a.busy}>{tr('Add domain')}</button>
        </form>
      )}
      <ErrorMessage error={a.error} />
    </Panel>
  );
}

/** New diagrams start from these (15.3). Existing diagrams keep their own settings. */
function DiagramDefaults() {
  const { O } = useSession();
  const url = `${O}/diagram-defaults`;
  const { data } = useQuery({ queryKey: ['diagram-defaults', O], queryFn: () => api.get<DiagramSettings>(url) });
  const a = useAction();
  const save = (s: Partial<DiagramSettings>) => void a.run(() => api.patch(url, s));
  if (!data) return null;
  return (
    <Panel title={tr('Diagram defaults')}>
      <div className="row">
        <Field label={tr('Line style')}>
          <select value={data.lineShape} onChange={(e) => save({ lineShape: e.target.value as DiagramSettings['lineShape'] })}>
            {LINE_SHAPES.map((s) => <option key={s} value={s}>{lineShapeLabel(s)}</option>)}
          </select>
        </Field>
        <Field label={tr('Grid size')}>
          <input type="number" min={4} max={100} key={data.gridSize} defaultValue={data.gridSize} onBlur={(e) => {
            const v = Number(e.target.value);
            if (v !== data.gridSize) save({ gridSize: v });
          }} />
        </Field>
        <label className="check"><input type="checkbox" checked={data.snapToGrid} onChange={(e) => save({ snapToGrid: e.target.checked })} /> {tr('Snap to grid')}</label>
      </div>
      <ErrorMessage error={a.error} />
    </Panel>
  );
}

/**
 * Makes the model read-only, where another system such as LeanIX is its authority (15.19). Nobody can
 * then change objects, relationships or domains here, though imports still can, and diagrams stay editable.
 */
function ReadOnlyModel() {
  const { O, org } = useSession();
  const a = useAction();
  const readOnly = !!org.modelReadOnly;
  return (
    <Panel title={tr('Read-only model')}>
      <label className="check">
        <input type="checkbox" checked={readOnly} disabled={a.busy} onChange={(e) => void a.run(() => api.put(`${O}/read-only`, { readOnly: e.target.checked }))} />
        {tr('Make the model read-only')}
      </label>
      <p className="muted hint">
        {readOnly
          ? tr('Nobody, Administrators included, can create, change or delete objects, relationships or domains, or restore them from the archive. Administrators can still import, and change the metamodel. Diagrams can still be created and changed from what is in the model.')
          : tr('Turn this on when another system, such as LeanIX, is the model’s authority and Flow only shows it.')}
      </p>
      <ErrorMessage error={a.error} />
    </Panel>
  );
}

/** Share links on or off for the whole organisation (11.5). Off stops existing links without deleting them. */
function Sharing() {
  const { O } = useSession();
  const url = `${O}/sharing`;
  const { data } = useQuery({ queryKey: ['sharing', O], queryFn: () => api.get<{ enabled: boolean }>(url) });
  const a = useAction();
  if (!data) return null;
  return (
    <Panel title={tr('Share links')}>
      <label className="check">
        <input type="checkbox" checked={data.enabled} disabled={a.busy} onChange={(e) => void a.run(() => api.put(url, { enabled: e.target.checked }))} />
        {tr('Allow share links')}
      </label>
      <p className="muted hint">
        {data.enabled
          ? tr('Architects and Administrators can share a read-only live view of a diagram with people who have no account.')
          : tr('Existing share links do not work, and no new ones can be made. Turning this back on restores the existing links.')}
      </p>
      <ErrorMessage error={a.error} />
    </Panel>
  );
}

/**
 * What everyone in the organisation is told when they sign in (15.10). Turning it off keeps the text,
 * and saving it on shows it again to those who have already dismissed it, though not to the
 * Administrator who saved it, who can preview it here instead.
 */
function AnnouncementSettings() {
  const { O, org } = useSession();
  const { data } = useAnnouncement();
  const [enabled, setEnabled] = useState(false);
  const [text, setText] = useState('');
  const [previewing, setPreviewing] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const a = useAction();
  useEffect(() => {
    if (!data) return;
    setEnabled(data.enabled);
    setText(data.text);
  }, [data?.enabled, data?.text]);
  if (!data) return null;
  const changed = enabled !== data.enabled || text !== data.text;
  const save = () => {
    setNotice(null);
    void a.run(async () => {
      const saved = await api.put<Announcement>(`${O}/announcement`, { enabled, text });
      if (saved.enabled && saved.updatedAt) markAnnouncementSeen(org.id, saved.updatedAt);
      setNotice(saved.enabled ? tr('Saved. Everyone sees it when they next sign in.') : tr('Saved. Nobody is shown it.'));
    });
  };
  return (
    <Panel title={tr('Announcement')}>
      <p className="muted">{tr('A message shown to everyone in the organisation when they sign in. They see it once each time they sign in, and again if you change it.')}</p>
      <form onSubmit={(e) => { e.preventDefault(); save(); }}>
        <label className="check">
          <input type="checkbox" checked={enabled} onChange={(e) => { setEnabled(e.target.checked); setNotice(null); }} />
          {tr('Show the announcement when people sign in')}
        </label>
        <Field label={tr('Announcement text')} error={a.fields.find((f) => f.field === 'text')?.message}
          hint={tr('Use **bold**, *italics*, [a link](https://example.com), lists and headings. At most {{max, number}} characters.', { max: ANNOUNCEMENT_MAX_LENGTH })}>
          <MarkdownField value={text} onChange={(v) => { setText(v); setNotice(null); }} label={tr('Announcement text')} rows={6} />
        </Field>
        <ErrorMessage error={a.error} />
        <div className="row">
          <button className="primary" disabled={a.busy || !changed}>{a.busy ? tr('Saving') : tr('Save announcement')}</button>
          <button type="button" disabled={!text.trim()} onClick={() => setPreviewing(true)}>{tr('Preview')}</button>
        </div>
      </form>
      {notice && <p className="notice" role="status">{notice}</p>}
      {previewing && <AnnouncementDialog text={text} onClose={() => setPreviewing(false)} />}
    </Panel>
  );
}

/**
 * The LeanIX connector, on or off (12.8, 15.6). Off, nothing else mentions LeanIX, and its connection is kept
 * for when it is turned on again.
 */
function Leanix({ on }: { on: boolean }) {
  const { O } = useSession();
  const a = useAction();
  return (
    <Panel title={tr('LeanIX connection')}>
      <label className="check">
        <input type="checkbox" checked={on} disabled={a.busy} onChange={(e) => void a.run(() => api.put(`${O}/connectors/leanix/enabled`, { enabled: e.target.checked }))} />
        {tr('Use the LeanIX connector')}
      </label>
      <p className="muted hint">
        {on
          ? tr('Lets an Administrator import fact sheets on the Import page. The token is stored encrypted, and is never shown again.')
          : tr('Turn this on to import fact sheets from LeanIX. The metamodel needs LeanIX\'s fact sheet types, such as those of the LeanIX v4 model from flow-models.')}
      </p>
      <ErrorMessage error={a.error} />
      {on && <LeanixConnection />}
    </Panel>
  );
}

/** How to reach LeanIX (15.6). The token goes in and never comes back, so the form can only replace it. */
function LeanixConnection() {
  const { O } = useSession();
  const url = `${O}/connectors/leanix`;
  const { data } = useQuery({ queryKey: ['leanix-settings', O], queryFn: () => api.get<{ settings: LeanixSettings | null }>(url) });
  const saved = data?.settings ?? null;
  const [address, setAddress] = useState('');
  const [workspace, setWorkspace] = useState('');
  const [token, setToken] = useState('');
  const [notice, setNotice] = useState<string | null>(null);
  const a = useAction();
  useEffect(() => {
    setAddress(saved?.url ?? '');
    setWorkspace(saved?.workspace ?? '');
  }, [saved?.url, saved?.workspace]);
  const fieldError = (name: string) => a.fields.find((f) => f.field === name)?.message;
  const save = () => {
    setNotice(null);
    void a.run(async () => {
      await api.put(url, { url: address, workspace, ...(token.trim() ? { token } : {}) });
      setToken('');
      setNotice(tr('Saved.'));
    });
  };
  const test = () => {
    setNotice(null);
    void a.run(async () => {
      const r = await api.post<{ factSheets: number }>(`${url}/test`);
      setNotice(tr('Connected. This workspace has {{count, number}} fact sheets.', { count: r.factSheets }));
    });
  };
  const remove = () => {
    setNotice(null);
    void a.run(async () => { await api.del(url); setToken(''); setNotice(tr('Removed.')); });
  };
  return (
    <>
      <form className="row" onSubmit={(e) => { e.preventDefault(); save(); }}>
        <Field label={tr('LeanIX URL')} error={fieldError('url')}><input value={address} placeholder="https://acme.leanix.net" autoComplete="off" onChange={(e) => setAddress(e.target.value)} /></Field>
        <Field label={tr('Workspace')} error={fieldError('workspace')}><input value={workspace} autoComplete="off" onChange={(e) => setWorkspace(e.target.value)} /></Field>
        <Field label={tr('API token')} error={fieldError('token')} hint={saved ? tr('Saved. Leave blank to keep it.') : undefined}><input type="password" value={token} autoComplete="new-password" onChange={(e) => setToken(e.target.value)} /></Field>
        <button disabled={a.busy}>{tr('Save connection')}</button>
        {saved && <button type="button" disabled={a.busy} onClick={test}>{tr('Test connection')}</button>}
        {saved && <button type="button" disabled={a.busy} onClick={remove}>{tr('Remove')}</button>}
      </form>
      {notice && <p className="notice" role="status">{notice}</p>}
      <ErrorMessage error={a.error} />
    </>
  );
}

export function SettingsPage() {
  const { M, O, org } = useSession();
  const isAdmin = isAdministrator(org.roles);
  // Only its switch mentions LeanIX until an Administrator turns it on (15.6).
  const mm = useQuery({ queryKey: ['metamodel', M], queryFn: () => api.get<Metamodel>(M), enabled: isAdmin });
  const canSeeMembers = hasAccess(org.roles, ACCESS.modelRead);
  const [orgName, setOrgName] = useState(org.name);
  const a = useAction();

  return (
    <>
      {isAdmin && <DiagramDefaults />}
      {isAdmin && mm.data && <Leanix on={usesLeanix(mm.data)} />}
      {isAdmin && <ReadOnlyModel />}
      {isAdmin && <Sharing />}
      {isAdmin && <AnnouncementSettings />}
      <Panel title={tr('Organisation')}>
        {isAdmin ? (
          <form className="row" onSubmit={(e) => { e.preventDefault(); void a.run(() => api.patch(O, { name: orgName })); }}>
            <Field label={tr('Name')}><input value={orgName} onChange={(e) => setOrgName(e.target.value)} /></Field>
            <button disabled={a.busy}>{tr('Save name')}</button>
          </form>
        ) : <p>{org.name}</p>}
        <ErrorMessage error={a.error} />
      </Panel>
      {canSeeMembers && <Workspaces isAdmin={isAdmin} />}
      {canSeeMembers && <Domains />}
      {isAdmin && <ResetOrganisation />}
    </>
  );
}
