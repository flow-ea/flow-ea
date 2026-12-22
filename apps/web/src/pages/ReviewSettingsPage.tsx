import {
  storedAttributes,
  AI_AUTH_STYLES, ANTHROPIC_URL, DEFAULT_AI_MODEL, DEFAULT_AI_PRICES, MAX_DRY_RUN_OBJECTS, PROPOSABLE_KINDS, REVIEW_TEMPLATES, SOURCE_GUIDANCE_TEMPLATES,
  SIGN_INS, type AiModel, type AiSettings, type Authority, type Metamodel, type ProposableKind, type Review, type ReviewRun, type ReviewSettings, type SignIn, type Source,
} from '@flow-ea/shared';
import { useQuery } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { api } from '../api';
import { ConnectedNotice, ConnectToTest, useReviewStart } from '../components/Connections';
import { FindingCard, RunProgress, RunTrace } from '../components/Findings';
import { Modal } from '../components/Modal';
import { ErrorMessage, Field, Panel, ShortAddress, useAction } from '../components/ui';
import { formatDateTime, formatDollars, tr } from '../i18n';
import { findingKindLabel, sourceStatusLabel } from '../labels';
import { useSession, type ModelObject } from '../session';

/**
 * Settings for reviews against sources (14.5 to 14.13) and the AI connection they use (15.9). Only
 * Administrators see this tab.
 */

/** The AI endpoint, key and model every AI feature uses (15.9). */
function AiConnection() {
  const { O } = useSession();
  const url = `${O}/ai`;
  const { data } = useQuery({ queryKey: ['ai', O], queryFn: () => api.get<{ settings: AiSettings | null }>(url) });
  const saved = data?.settings ?? null;
  const [address, setAddress] = useState(ANTHROPIC_URL);
  const [model, setModel] = useState(DEFAULT_AI_MODEL);
  const [authStyle, setAuthStyle] = useState<(typeof AI_AUTH_STYLES)[number]>('bearer');
  const [inputPrice, setInputPrice] = useState(String(DEFAULT_AI_PRICES.input));
  const [outputPrice, setOutputPrice] = useState(String(DEFAULT_AI_PRICES.output));
  const [token, setToken] = useState('');
  const [notice, setNotice] = useState<string | null>(null);
  // The endpoint's own models, offered as suggestions: an endpoint without a Models API still takes a typed id.
  const [models, setModels] = useState<AiModel[]>([]);
  const a = useAction();
  const listModels = () => {
    setNotice(null);
    void a.run(async () => {
      const r = await api.post<{ models: AiModel[] }>(`${url}/models`, { url: address, authStyle, ...(token.trim() ? { token } : {}) });
      setModels(r.models);
      setNotice(r.models.length ? tr('Models listed. Choose one under Model.') : tr('The endpoint lists no models. Type the model\'s id.'));
    });
  };
  useEffect(() => {
    if (!saved) return;
    setAddress(saved.url); setModel(saved.model); setAuthStyle(saved.authStyle);
    setInputPrice(String(saved.inputPrice)); setOutputPrice(String(saved.outputPrice));
  }, [saved]);
  const fieldError = (name: string) => a.fields.find((f) => f.field === name)?.message;
  return (
    <Panel title={tr('AI connection')}>
      <p className="muted">{tr('Every AI feature uses this. It speaks Anthropic\'s Messages API, from Anthropic or from a gateway or host that offers it. The key is stored encrypted, and is never shown again.')}</p>
      <form className="row" onSubmit={(e) => {
        e.preventDefault();
        setNotice(null);
        void a.run(async () => {
          await api.put(url, { url: address, model, authStyle, inputPrice: Number(inputPrice), outputPrice: Number(outputPrice), ...(token.trim() ? { token } : {}) });
          setToken('');
          setNotice(tr('Saved.'));
        });
      }}>
        <Field label={tr('Address')} error={fieldError('url')}><input value={address} onChange={(e) => setAddress(e.target.value)} /></Field>
        <Field label={tr('Model')} error={fieldError('model')} hint={tr('Choose from the endpoint\'s models, or type a model\'s id.')}>
          <input value={model} list="ai-models" onChange={(e) => setModel(e.target.value)} />
          <datalist id="ai-models">
            {models.map((m) => <option key={m.id} value={m.id}>{m.name === m.id ? m.id : m.name}</option>)}
          </datalist>
        </Field>
        <button type="button" disabled={a.busy || (!saved && !token.trim())} title={!saved && !token.trim() ? tr('Enter the key or token first') : undefined} onClick={listModels}>{tr('List models')}</button>
        <Field label={tr('Key or token')} error={fieldError('token')} hint={saved ? tr('Saved. Leave blank to keep it.') : undefined}>
          <input type="password" value={token} autoComplete="new-password" onChange={(e) => setToken(e.target.value)} />
        </Field>
        <Field label={tr('Send it as')}>
          <select value={authStyle} onChange={(e) => setAuthStyle(e.target.value as (typeof AI_AUTH_STYLES)[number])}>
            <option value="bearer">{tr('A bearer token')}</option>
            <option value="x-api-key">{tr('An API key (x-api-key)')}</option>
          </select>
        </Field>
        <Field label={tr('Input price per million tokens (USD)')} error={fieldError('inputPrice')}><input type="number" min={0} step="any" value={inputPrice} onChange={(e) => setInputPrice(e.target.value)} /></Field>
        <Field label={tr('Output price per million tokens (USD)')} error={fieldError('outputPrice')}><input type="number" min={0} step="any" value={outputPrice} onChange={(e) => setOutputPrice(e.target.value)} /></Field>
        <button disabled={a.busy}>{tr('Save connection')}</button>
        {saved && <button type="button" disabled={a.busy} onClick={() => { setNotice(null); void a.run(async () => { const r = await api.post<{ model: string }>(`${url}/test`); setNotice(tr('Connected to {{model}}.', { model: r.model })); }); }}>{tr('Test connection')}</button>}
        {saved && <button type="button" disabled={a.busy} onClick={() => { setNotice(null); void a.run(async () => { await api.del(url); setNotice(tr('Removed. Reviews are off until AI is connected again.')); }); }}>{tr('Remove')}</button>}
      </form>
      {notice && <p className="notice" role="status">{notice}</p>}
      <ErrorMessage error={a.error} />
    </Panel>
  );
}

/** Reviews on or off for the organisation, and the monthly limit (14.5, 14.13). */
function ReviewSwitch({ settings }: { settings: ReviewSettings }) {
  const { O } = useSession();
  const [limit, setLimit] = useState(settings.monthlyLimit === null ? '' : String(settings.monthlyLimit));
  useEffect(() => setLimit(settings.monthlyLimit === null ? '' : String(settings.monthlyLimit)), [settings.monthlyLimit]);
  // Shown at once, and put back if saving fails.
  const [enabled, setEnabled] = useState(settings.enabled);
  useEffect(() => setEnabled(settings.enabled), [settings.enabled]);
  const a = useAction();
  const save = (on: boolean) => {
    setEnabled(on);
    void a.run(() => api.put(`${O}/review-settings`, { enabled: on, monthlyLimit: limit.trim() === '' ? null : Number(limit) })).then((done) => { if (!done) setEnabled(settings.enabled); });
  };
  return (
    <Panel title={tr('Reviews')}>
      <p className="muted">{tr('Reviews compare objects with what other systems say about them, through the sources below, and propose findings that people accept or reject. Nothing in the model changes until someone accepts a finding. They do not depend on anyone\'s own AI setting.')}</p>
      <p className="muted">{tr('Governance tasks use this AI connection, these sources and this monthly limit too, and stop when reviews are turned off. People holding the governance role define and run them.')}</p>
      {!settings.aiConnected && <p className="notice">{tr('Connect AI above before turning reviews on.')}</p>}
      {settings.limitReached && <p className="notice" role="alert">{tr('This month\'s limit has been reached, so no reviews run until next month or until the limit is raised.')}</p>}
      <form className="row" onSubmit={(e) => { e.preventDefault(); save(enabled); }}>
        <label className="check"><input type="checkbox" checked={enabled} disabled={a.busy || (!enabled && !settings.aiConnected)} onChange={(e) => save(e.target.checked)} /> {tr('Reviews are on')}</label>
        <Field label={tr('Monthly limit (USD)')} hint={tr('Leave blank for no limit.')}><input type="number" min={0} step="any" value={limit} onChange={(e) => setLimit(e.target.value)} /></Field>
        <button disabled={a.busy}>{tr('Save limit')}</button>
        <span className="muted">{tr('Spent this month: {{amount}}', { amount: formatDollars(settings.spentThisMonth) })}</span>
      </form>
      <ErrorMessage error={a.error} />
    </Panel>
  );
}

const signInLabel = (x: SignIn) => ({
  person: tr('Each person signs in with their own account'), organisation: tr('Signs in as the organisation'), none: tr('Needs no sign-in'),
})[x];
const signInHint = (x: SignIn) => ({
  person: tr('Reviews read the source with the access of the person who starts them, who connects their account in Settings, Connections. Testing uses your own.'),
  organisation: tr('Reviews read the source with a client registered with it for your organisation, using its id and secret (client credentials).'),
  none: tr('For a server open to anyone who can reach it.'),
})[x];

/** Adds or changes a source: where it is, its guidance, its tools and how each type is found there (14.6 to 14.9, 14.12). */
function SourceEditor({ source, metamodel, onClose, onCreated }: { source: Source | null; metamodel: Metamodel; onClose: () => void; onCreated: (s: Source) => void }) {
  const { O } = useSession();
  const S = `${O}/sources`;
  const [current, setCurrent] = useState<Source | null>(source);
  const [name, setName] = useState(source?.name ?? '');
  const [url, setUrl] = useState(source?.url ?? '');
  const [signIn, setSignIn] = useState<SignIn>(source?.signIn ?? 'person');
  const [clientId, setClientId] = useState(source?.client && !source.client.registered ? source.client.id : '');
  const [clientSecret, setClientSecret] = useState('');
  const [scope, setScope] = useState(source?.scope ?? '');
  const [allowPrivate, setAllowPrivate] = useState(source?.allowPrivate ?? false);
  const [paused, setPaused] = useState(source?.status === 'paused');
  const [guidance, setGuidance] = useState(source?.guidance ?? '');
  const [allowed, setAllowed] = useState<string[]>(source?.allowedTools ?? []);
  const [locators, setLocators] = useState(source?.locators ?? []);
  const authorities = useQuery({ queryKey: ['source-authorities', O], queryFn: () => api.get<Authority[]>(`${O}/source-authorities`) });
  const a = useAction();
  const fieldError = (f: string) => a.fields.find((x) => x.field === f)?.message;
  const take = (s: Source) => { setCurrent(s); setAllowed(s.allowedTools); setLocators(s.locators); };
  const entered = current?.client && !current.client.registered ? current.client : null;
  // An empty client id removes the entered client, so that Flow registers itself where the source allows.
  const body = () => ({
    name, url, signIn, scope, allowPrivate, guidance, allowedTools: allowed, paused,
    ...(clientId.trim() ? { clientId: clientId.trim() } : entered ? { clearClient: true } : {}),
    ...(clientSecret.trim() ? { clientSecret } : {}),
  });
  const save = () => void a.run(async () => {
    if (current) {
      take(await api.put<Source>(`${S}/${current.id}`, body()));
    } else {
      const created = await api.post<Source>(S, { ...body(), allowedTools: [] });
      take(created);
      onCreated(created);
    }
    setClientSecret('');
  });
  const test = () => void a.run(async () => take(await api.post<Source>(`${S}/${current!.id}/test`)));
  const saveLocators = () => void a.run(async () => take(await api.put<Source>(`${S}/${current!.id}/locators`, { locators })));
  const locatorFor = (typeId: string) => locators.find((l) => l.objectTypeId === typeId);
  const setLocator = (typeId: string, change: { attributeKey?: string | null; searchByName?: boolean } | null) => {
    const rest = locators.filter((l) => l.objectTypeId !== typeId);
    if (!change) { setLocators(rest); return; }
    const was = locatorFor(typeId) ?? { objectTypeId: typeId, attributeKey: null, searchByName: true };
    setLocators([...rest, { ...was, ...change }]);
  };
  const authority = (typeId: string, key: string | null) => authorities.data?.find((x) => x.objectTypeId === typeId && x.attributeKey === key)?.sourceId === current?.id;
  const toggleAuthority = (typeId: string, key: string | null, on: boolean) =>
    void a.run(() => api.put(`${O}/source-authorities`, { objectTypeId: typeId, attributeKey: key, sourceId: on ? current!.id : null }));
  const located = locators.filter((l) => metamodel.objectTypes.some((t) => t.id === l.objectTypeId));

  return (
    <Modal title={current ? tr('Source: {{name}}', { name: current.name }) : tr('Add a source')} wide onClose={onClose}>
      <div className="modal-scroll">
        <form onSubmit={(e) => { e.preventDefault(); save(); }}>
          <p className="muted">{tr('A remote MCP server, reached over HTTP. Reviews use only the tools ticked below.')}</p>
          <div className="row">
            <Field label={tr('Name')} error={fieldError('name')}><input value={name} onChange={(e) => setName(e.target.value)} required /></Field>
            <Field label={tr('Address')} error={fieldError('url')}><input value={url} placeholder="https://" onChange={(e) => setUrl(e.target.value)} required /></Field>
          </div>
          <fieldset className="choices">
            <legend>{tr('Signing in')}</legend>
            {SIGN_INS.map((x) => (
              <label key={x} className="check">
                <input type="radio" name="sign-in" checked={signIn === x} onChange={() => setSignIn(x)} /> {signInLabel(x)}
              </label>
            ))}
            <p className="muted">{signInHint(signIn)}</p>
            {signIn !== 'none' && (
              <div className="row">
                <Field label={signIn === 'organisation' ? tr('Client id') : tr('Client id (optional)')} error={fieldError('clientId')}
                  hint={signIn === 'person' ? (current?.client?.registered ? tr('Flow registered itself with this source.') : tr('Leave blank for Flow to register itself, where the source allows it.')) : undefined}>
                  <input value={clientId} autoComplete="off" onChange={(e) => setClientId(e.target.value)} />
                </Field>
                <Field label={tr('Client secret')} error={fieldError('clientSecret')} hint={entered?.secretSet ? tr('Saved. Leave blank to keep it.') : signIn === 'person' ? tr('Only if the source gave one.') : undefined}>
                  <input type="password" value={clientSecret} autoComplete="new-password" onChange={(e) => setClientSecret(e.target.value)} />
                </Field>
                <Field label={tr('Scopes')} hint={tr('Separated by spaces. Leave blank for what the source offers.')}>
                  <input value={scope} onChange={(e) => setScope(e.target.value)} />
                </Field>
              </div>
            )}
            {current?.organisationConnection?.status === 'lapsed' && (
              <p className="error" role="alert">{tr('Signing in as the organisation failed and needs attention: {{message}}', { message: current.organisationConnection.message ?? '' })}</p>
            )}
          </fieldset>
          <div className="row">
            <label className="check"><input type="checkbox" checked={allowPrivate} onChange={(e) => setAllowPrivate(e.target.checked)} /> {tr('Allow a private or internal address')}</label>
            <label className="check"><input type="checkbox" checked={paused} onChange={(e) => setPaused(e.target.checked)} /> {tr('Paused: reviews skip it')}</label>
          </div>
          {allowPrivate && <p className="notice">{tr('Only allow this for a server you run inside your network. Otherwise a source could reach services such as Keycloak or the database.')}</p>}
          <Field label={tr('Guidance')} hint={tr('What the source holds and how to find things in it. Every review using it is given this.')}>
            <textarea rows={8} value={guidance} onChange={(e) => setGuidance(e.target.value)} />
          </Field>
          <div className="row">
            <span className="muted">{tr('Start from:')}</span>
            {SOURCE_GUIDANCE_TEMPLATES.map((t) => <button type="button" key={t.key} onClick={() => setGuidance(t.body)}>{t.name}</button>)}
          </div>
          {current && current.tools.length > 0 && (
            <fieldset className="choices">
              <legend>{tr('Tools reviews may use')}</legend>
              {current.tools.map((t) => (
                <label key={t.name} className="check">
                  <input type="checkbox" checked={allowed.includes(t.name)} onChange={(e) => setAllowed(e.target.checked ? [...allowed, t.name] : allowed.filter((x) => x !== t.name))} />
                  {' '}<code>{t.name}</code> {t.description}
                  {!t.readOnly && <strong className="error"> {tr('Not marked read-only: it may change things in the source.')}</strong>}
                </label>
              ))}
            </fieldset>
          )}
          <ErrorMessage error={a.error} />
          {current && <ConnectToTest error={a.error} sourceId={current.id} />}
          <ConnectedNotice />
          <div className="row">
            <button className="primary" disabled={a.busy}>{current ? tr('Save source') : tr('Add source')}</button>
            {current && <button type="button" disabled={a.busy} onClick={test}>{tr('Test connection')}</button>}
            {current && <span className="muted">{sourceStatusLabel(current.status)}{current.statusMessage ? ` · ${current.statusMessage}` : ''}</span>}
          </div>
        </form>

        {current && (
          <>
            <h3>{tr('Finding objects here')}</h3>
            <p className="muted">{tr('For each type, where its objects are in this source: from an attribute holding a link or an id, by searching for the name, or both. A type with no rule is not reviewed against this source.')}</p>
            <table>
              <thead><tr><th>{tr('Type')}</th><th>{tr('Reviewed here')}</th><th>{tr('From attribute')}</th><th>{tr('Search by name')}</th><th>{tr('Authoritative for')}</th></tr></thead>
              <tbody>
                {metamodel.objectTypes.map((t) => {
                  const l = locatorFor(t.id);
                  const own = storedAttributes(t.attributes);
                  return (
                    <tr key={t.id}>
                      <td>{t.name}</td>
                      <td><input type="checkbox" aria-label={tr('Review {{type}} here', { type: t.name })} checked={!!l} onChange={(e) => setLocator(t.id, e.target.checked ? {} : null)} /></td>
                      <td>
                        {l && (
                          <select aria-label={tr('Attribute')} value={l.attributeKey ?? ''} onChange={(e) => setLocator(t.id, { attributeKey: e.target.value || null })}>
                            <option value="">{tr('None')}</option>
                            {own.map((x) => <option key={x.key} value={x.key}>{x.name}</option>)}
                          </select>
                        )}
                      </td>
                      <td>{l && <input type="checkbox" aria-label={tr('Search by name')} checked={l.searchByName} onChange={(e) => setLocator(t.id, { searchByName: e.target.checked })} />}</td>
                      <td>
                        {l && [{ key: null as string | null, name: tr('Status') }, ...own.map((x) => ({ key: x.key as string | null, name: x.name }))].map((x) => (
                          <label key={x.key ?? '$status'} className="check"><input type="checkbox" checked={authority(t.id, x.key)} onChange={(e) => toggleAuthority(t.id, x.key, e.target.checked)} /> {x.name}</label>
                        ))}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
            <div className="row">
              <button className="primary" disabled={a.busy || located.some((l) => !l.attributeKey && !l.searchByName)} onClick={saveLocators}>{tr('Save how objects are found')}</button>
            </div>
          </>
        )}
      </div>
      <div className="row"><button onClick={onClose}>{tr('Close')}</button></div>
    </Modal>
  );
}

function Sources({ metamodel }: { metamodel: Metamodel }) {
  const { O } = useSession();
  const { data, error } = useQuery({ queryKey: ['sources', O], queryFn: () => api.get<Source[]>(`${O}/sources`) });
  // The open source is in the address, so that coming back from signing in to it reopens it (14.26).
  const [params, setParams] = useSearchParams();
  const openId = params.get('source');
  // A source just added is shown until the list is fetched again with it.
  const [added, setAdded] = useState<Source | null>(null);
  const editing: Source | 'new' | null = openId === 'new' ? 'new' : data?.find((x) => x.id === openId) ?? (added?.id === openId ? added : null);
  const setEditing = (s: Source | 'new' | null) => setParams((p) => {
    const next = new URLSearchParams(p);
    if (s) next.set('source', s === 'new' ? 'new' : s.id); else next.delete('source');
    return next;
  });
  const [removing, setRemoving] = useState<Source | null>(null);
  const a = useAction();
  return (
    <Panel title={tr('Sources')} actions={<button onClick={() => setEditing('new')}>{tr('Add source')}</button>}>
      <ErrorMessage error={error ?? a.error} />
      <table className="sources">
        <thead><tr><th>{tr('Name')}</th><th>{tr('Address')}</th><th>{tr('Status')}</th><th>{tr('Last used')}</th><th>{tr('Used by')}</th><th /></tr></thead>
        <tbody>
          {data?.map((s) => (
            <tr key={s.id}>
              <td><button className="link" onClick={() => setEditing(s)}>{s.name}</button></td>
              <td><ShortAddress url={s.url} max={40} /></td>
              <td>{sourceStatusLabel(s.status)}{s.statusMessage ? ` · ${s.statusMessage}` : ''}</td>
              <td>{s.lastUsedAt ? formatDateTime(s.lastUsedAt) : '—'}</td>
              <td>{[...s.reviews, ...s.tasks].map((r) => r.name).join(', ') || '—'}</td>
              <td className="actions">
                <button onClick={() => setEditing(s)}>{tr('Edit')}</button>
                <button disabled={a.busy} onClick={() => void a.run(() => api.post(`${O}/sources/${s.id}/test`))}>{tr('Test')}</button>
                <button className="danger" onClick={() => setRemoving(s)}>{tr('Remove')}</button>
              </td>
            </tr>
          ))}
          {data?.length === 0 && <tr><td colSpan={6} className="muted">{tr('No sources yet. Add one, such as GitHub, GitLab, Confluence or ServiceNow.')}</td></tr>}
        </tbody>
      </table>
      {editing && <SourceEditor key={editing === 'new' ? 'new' : editing.id} source={editing === 'new' ? null : editing} metamodel={metamodel} onClose={() => setEditing(null)} onCreated={(created) => { setAdded(created); setEditing(created); }} />}
      {removing && (
        <Modal title={tr('Remove {{name}}?', { name: removing.name })} onClose={() => setRemoving(null)}>
          <p>{tr('It is taken out of every review. Findings only it supported are closed, and every excerpt it gave is deleted. Links to what it said are kept.')}</p>
          <div className="row">
            <button className="danger" disabled={a.busy} onClick={() => void a.run(async () => { await api.del(`${O}/sources/${removing.id}`); setRemoving(null); })}>{tr('Remove source')}</button>
            <button onClick={() => setRemoving(null)}>{tr('Cancel')}</button>
          </div>
        </Modal>
      )}
    </Panel>
  );
}

/** Tries a review on a few sample objects before it is saved, storing nothing (14.10). */
function TrialRun({ definition, metamodel }: { definition: object & { objectTypeIds: string[] }; metamodel: Metamodel }) {
  const { W, workspace } = useSession();
  const [q, setQ] = useState('');
  const [picked, setPicked] = useState<{ id: string; name: string }[]>([]);
  const [runId, setRunId] = useState<string | null>(null);
  const [trace, setTrace] = useState(false);
  const typeId = definition.objectTypeIds[0];
  const candidates = useQuery({
    queryKey: ['objects', W, 'trial', typeId, q],
    queryFn: () => api.get<ModelObject[]>(`${W}/objects?objectTypeId=${typeId}&limit=20${q ? `&q=${encodeURIComponent(q)}` : ''}`),
    enabled: !!typeId && !!workspace,
  });
  const result = useQuery({
    queryKey: ['review-run', W, runId, 'trace'],
    queryFn: () => api.get<ReviewRun & { dryFindings: { fingerprint: string; objectId: string; kind: string; summary: string; proposal: unknown; confidence: number | null; evidence: { sourceName: string; link: string | null; excerpt: string | null }[] }[] }>(`${W}/review-runs/${runId}`),
    enabled: !!runId,
    refetchInterval: (x) => (x.state.data && (x.state.data.status === 'queued' || x.state.data.status === 'running') ? 2000 : false),
  });
  const a = useAction();
  const review = useReviewStart();
  if (!workspace) return null;
  const names = new Map(picked.map((p) => [p.id, p.name]));
  return (
    <section>
      <h3>{tr('Try it')}</h3>
      <p className="muted">{tr('Runs this review on up to {{count, number}} objects in {{workspace}} and shows what it would find. Nothing is stored.', { count: MAX_DRY_RUN_OBJECTS, workspace: workspace.name })}</p>
      <div className="row">
        <Field label={tr('Find objects of the first type')}><input value={q} onChange={(e) => setQ(e.target.value)} /></Field>
        <select aria-label={tr('Sample objects')} multiple value={picked.map((p) => p.id)} onChange={(e) => {
          const ids = [...e.target.selectedOptions].map((o) => o.value).slice(0, MAX_DRY_RUN_OBJECTS);
          setPicked(ids.map((id) => ({ id, name: candidates.data?.find((c) => c.id === id)?.name ?? picked.find((p) => p.id === id)?.name ?? id })));
        }}>
          {candidates.data?.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
        </select>
        <button type="button" disabled={a.busy || picked.length === 0} onClick={() => review.start(a.run,
          (without) => api.post<ReviewRun>(`${W}/review-runs`, { dryRun: true, definition, objectIds: picked.map((p) => p.id), ...(without ? { withoutUnconnected: true } : {}) }),
          (r) => setRunId(r.id))}>{tr('Try it')}</button>
      </div>
      {review.notice}
      <ErrorMessage error={a.error} />
      {runId && <RunProgress runId={runId} />}
      {runId && <button type="button" className="link" onClick={() => setTrace(true)}>{tr('Show the trace')}</button>}
      {result.data?.dryFindings.map((f) => (
        <FindingCard key={f.fingerprint} metamodel={metamodel} names={names} canAct={false} showObject finding={{
          id: f.fingerprint, workspaceId: W, objectId: f.objectId, objectName: names.get(f.objectId) ?? '', objectTypeId: typeId ?? '',
          reviewId: null, reviewName: null, runId, kind: f.kind as never, summary: f.summary, proposal: f.proposal as never, confidence: f.confidence,
          status: 'open', reason: null, sourceCount: new Set(f.evidence.map((e) => e.sourceName)).size, authoritativeSourceId: null, owner: null,
          evidence: f.evidence.map((e, i) => ({ id: String(i), sourceId: null, sourceName: e.sourceName, link: e.link, excerpt: e.excerpt, readAt: result.data!.createdAt, confidence: null, readAs: null, readBy: null })),
          createdAt: result.data!.createdAt, closedAt: null, closedBy: null,
        }} />
      ))}
      {trace && runId && <RunTrace runId={runId} onClose={() => setTrace(false)} />}
    </section>
  );
}

/** Adds or changes a review: types, sources, kinds, budget and instructions (14.10). */
function ReviewEditor({ review, metamodel, sources, onClose }: { review: Review | null; metamodel: Metamodel; sources: Source[]; onClose: () => void }) {
  const { O } = useSession();
  const [name, setName] = useState(review?.name ?? '');
  const [types, setTypes] = useState<string[]>(review?.objectTypeIds ?? []);
  const [chosen, setChosen] = useState<string[]>(review?.sourceIds ?? []);
  const [kinds, setKinds] = useState<ProposableKind[]>(review?.kinds ?? [...PROPOSABLE_KINDS]);
  const [budget, setBudget] = useState(String(review?.budget ?? 0.5));
  const [instructions, setInstructions] = useState(review?.instructions ?? '');
  const a = useAction();
  const toggle = <T,>(list: T[], v: T, on: boolean) => (on ? [...list, v] : list.filter((x) => x !== v));
  const definition = { objectTypeIds: types, sourceIds: chosen, kinds, budget: Number(budget), instructions };
  const fieldError = (f: string) => a.fields.find((x) => x.field === f)?.message;
  const save = () => void a.run(async () => {
    const body = { ...definition, name };
    if (review) await api.put(`${O}/reviews/${review.id}`, body); else await api.post(`${O}/reviews`, body);
    onClose();
  });
  return (
    <Modal title={review ? tr('Review: {{name}}', { name: review.name }) : tr('Add a review')} wide onClose={onClose}>
      <div className="modal-scroll">
        <form onSubmit={(e) => { e.preventDefault(); save(); }}>
          <Field label={tr('Name')} error={fieldError('name')}><input value={name} onChange={(e) => setName(e.target.value)} required /></Field>
          <fieldset className="choices">
            <legend>{tr('Types it reviews, with their subtypes')}</legend>
            {metamodel.objectTypes.map((t) => <label key={t.id} className="check"><input type="checkbox" checked={types.includes(t.id)} onChange={(e) => setTypes(toggle(types, t.id, e.target.checked))} /> {t.name}</label>)}
            {fieldError('objectTypeIds') && <span className="field-error">{fieldError('objectTypeIds')}</span>}
          </fieldset>
          <fieldset className="choices">
            <legend>{tr('Sources it uses')}</legend>
            {sources.map((s) => <label key={s.id} className="check"><input type="checkbox" checked={chosen.includes(s.id)} onChange={(e) => setChosen(toggle(chosen, s.id, e.target.checked))} /> {s.name}</label>)}
            {sources.length === 0 && <span className="muted">{tr('Add a source first.')}</span>}
          </fieldset>
          <fieldset className="choices">
            <legend>{tr('Kinds of finding it may propose')}</legend>
            {PROPOSABLE_KINDS.map((k) => <label key={k} className="check"><input type="checkbox" checked={kinds.includes(k)} onChange={(e) => setKinds(toggle(kinds, k, e.target.checked))} /> {findingKindLabel(k)}</label>)}
          </fieldset>
          <Field label={tr('What to check')} error={fieldError('instructions')} hint={tr('In plain words. The review is also given each source\'s guidance and the metamodel.')}>
            <textarea rows={8} value={instructions} onChange={(e) => setInstructions(e.target.value)} />
          </Field>
          <div className="row">
            <span className="muted">{tr('Start from:')}</span>
            {REVIEW_TEMPLATES.map((t) => <button type="button" key={t.key} onClick={() => { setInstructions(t.body); if (!name) setName(t.name); }}>{t.name}</button>)}
          </div>
          <div className="row">
            <Field label={tr('Budget per object (USD)')} error={fieldError('budget')}><input type="number" min={0.01} step="any" value={budget} onChange={(e) => setBudget(e.target.value)} /></Field>
          </div>
          <ErrorMessage error={a.error} />
          <div className="row">
            <button className="primary" disabled={a.busy}>{review ? tr('Save review') : tr('Add review')}</button>
            <button type="button" onClick={onClose}>{tr('Cancel')}</button>
          </div>
        </form>
        {types.length > 0 && chosen.length > 0 && kinds.length > 0 && instructions.trim() && <TrialRun definition={definition} metamodel={metamodel} />}
      </div>
    </Modal>
  );
}

function Reviews({ metamodel }: { metamodel: Metamodel }) {
  const { O } = useSession();
  const reviews = useQuery({ queryKey: ['reviews', O], queryFn: () => api.get<Review[]>(`${O}/reviews`) });
  const sources = useQuery({ queryKey: ['sources', O], queryFn: () => api.get<Source[]>(`${O}/sources`) });
  // The open review is in the address, like the open source, so coming back from signing in to a source while trying it reopens it.
  const [params, setParams] = useSearchParams();
  const openId = params.get('review');
  const editing: Review | 'new' | null = openId === 'new' ? 'new' : reviews.data?.find((r) => r.id === openId) ?? null;
  const setEditing = (r: Review | 'new' | null) => setParams((p) => {
    const next = new URLSearchParams(p);
    if (r) next.set('review', r === 'new' ? 'new' : r.id); else next.delete('review');
    return next;
  });
  const a = useAction();
  const typeNames = (ids: string[]) => ids.map((id) => metamodel.objectTypes.find((t) => t.id === id)?.name ?? '').join(', ');
  const sourceNames = (ids: string[]) => ids.map((id) => sources.data?.find((s) => s.id === id)?.name ?? '').join(', ');
  return (
    <Panel title={tr('Review definitions')} actions={<button onClick={() => setEditing('new')}>{tr('Add review')}</button>}>
      <ErrorMessage error={reviews.error ?? a.error} />
      <table>
        <thead><tr><th>{tr('Name')}</th><th>{tr('Types')}</th><th>{tr('Sources')}</th><th /></tr></thead>
        <tbody>
          {reviews.data?.map((r) => (
            <tr key={r.id}>
              <td><button className="link" onClick={() => setEditing(r)}>{r.name}</button></td>
              <td>{typeNames(r.objectTypeIds)}</td>
              <td>{sourceNames(r.sourceIds) || tr('No sources left')}</td>
              <td className="actions">
                <button onClick={() => setEditing(r)}>{tr('Edit')}</button>
                <button className="danger" disabled={a.busy} onClick={() => void a.run(() => api.del(`${O}/reviews/${r.id}`))}>{tr('Delete')}</button>
              </td>
            </tr>
          ))}
          {reviews.data?.length === 0 && <tr><td colSpan={4} className="muted">{tr('No reviews yet.')}</td></tr>}
        </tbody>
      </table>
      {editing && sources.data && <ReviewEditor key={editing === 'new' ? 'new' : editing.id} review={editing === 'new' ? null : editing} metamodel={metamodel} sources={sources.data} onClose={() => setEditing(null)} />}
    </Panel>
  );
}

export function ReviewSettingsPage() {
  const { M, O } = useSession();
  const mm = useQuery({ queryKey: ['metamodel', M], queryFn: () => api.get<Metamodel>(M) });
  const settings = useQuery({ queryKey: ['review-settings', O], queryFn: () => api.get<ReviewSettings>(`${O}/review-settings`) });
  return (
    <>
      <AiConnection />
      {settings.data && <ReviewSwitch settings={settings.data} />}
      {mm.data && <Sources metamodel={mm.data} />}
      {mm.data && <Reviews metamodel={mm.data} />}
    </>
  );
}
