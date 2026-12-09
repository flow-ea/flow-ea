import { validateAttributes, type ConnectorLine, type Metamodel } from '@flow-ea/shared';
import { useQuery } from '@tanstack/react-query';
import { useEffect, useRef, useState } from 'react';
import { api } from '../api';
import { AttributeForm, defaultValues } from '../components/AttributeForm';
import { Modal } from '../components/Modal';
import { ErrorMessage, Field, useAction } from '../components/ui';
import { useSession, type ModelObject, type ModelRelationship } from '../session';
import { tr } from '../i18n';

interface Option { relationshipTypeId: string; label: string; sourceId: string; targetId: string }

/** What the line could be through a connector type, one way round (3.24). */
interface ConnectorDirection {
  providerId: string; consumerId: string;
  choices: ConnectorChoice[];
  existing: { line: ConnectorLine; object: ModelObject; shown: boolean }[];
  available: ModelObject[];
}
interface ConnectorChoice { ownerTypeId: string; creatableTypeIds: string[]; consumerRelationshipTypeId: string; consumerConnectorIsSource: boolean }

/** One answer to "what is this line?", which the first step lists. */
type Pick =
  | { kind: 'reuse'; key: string; relationship: ModelRelationship }
  | { kind: 'new'; key: string; option: Option }
  | { kind: 'connector'; key: string; way: ConnectorDirection; choice: ConnectorChoice };

type Step = { kind: 'pick' } | { kind: 'attributes'; option: Option } | { kind: 'connector'; way: ConnectorDirection; choice: ConnectorChoice };

/** English chooses "a" or "an" by sound, so it has two sentences, and other languages translate both alike. */
const provides = (provider: string, type: string, consumer: string) => (/^[aeiou]/i.test(type)
  ? tr('{{provider}} provides an {{type}} to {{consumer}}', { provider, type, consumer })
  : tr('{{provider}} provides a {{type}} to {{consumer}}', { provider, type, consumer }));

/**
 * Draws a relationship (3.5). The first step is only "which relationship?", each answer one click:
 * reuse one already in the model, create one of the types the metamodel and this diagram type allow,
 * or go through a connector type such as an interface (3.24). An ordinary relationship is made at
 * once unless it has required attributes. A connector opens a second step to configure it: one
 * already joining the two, one the provider has, or a new one by name.
 *
 * When only one answer is possible there is nothing to ask, so a drag between two cards just
 * connects them, or goes straight to the connector's step. The keyboard route, through the object
 * chooser, always shows its answer, because arrow keys change the chooser on the way to a target.
 */
export function ConnectDialog({ diagramId, sourceId, targetId: initialTarget, placed, shownEdges, shownConnectors, objects, metamodel, defaultDomainId, onClose, onReuse, onCreated, onConnector }: {
  diagramId: string;
  sourceId: string;
  targetId: string | null;
  placed: string[];
  shownEdges: ReadonlySet<string>;
  shownConnectors: ReadonlySet<string>;
  objects: ReadonlyMap<string, ModelObject>;
  metamodel: Metamodel;
  defaultDomainId: string | null;
  onClose: () => void;
  onReuse: (r: ModelRelationship) => void;
  onCreated: (r: ModelRelationship) => void;
  /** A connector line to draw, with the object it stands for (3.24). */
  onConnector: (line: ConnectorLine, object: ModelObject) => void;
}) {
  const { W } = useSession();
  const [targetId, setTargetId] = useState(initialTarget ?? '');
  const [step, setStep] = useState<Step>({ kind: 'pick' });
  const a = useAction();

  const options = useQuery({
    queryKey: ['relationship-options', W, sourceId, targetId],
    queryFn: () => api.get<Option[]>(`${W}/relationship-options?sourceId=${sourceId}&targetId=${targetId}`),
    enabled: !!targetId, gcTime: 0,
  });
  const existing = useQuery({
    queryKey: ['relationships', W, sourceId, targetId],
    queryFn: () => api.get<ModelRelationship[]>(`${W}/relationships?objectId=${sourceId}&limit=500`),
    enabled: !!targetId, gcTime: 0,
  });
  const connectorQuery = useQuery({
    queryKey: ['connector-options', W, diagramId, sourceId, targetId],
    queryFn: () => api.get<{ directions: ConnectorDirection[] }>(`${W}/diagrams/${diagramId}/connector-options?sourceId=${sourceId}&targetId=${targetId}`),
    enabled: !!targetId, gcTime: 0,
  });

  const between = (r: ModelRelationship) => (r.sourceId === sourceId && r.targetId === targetId) || (r.sourceId === targetId && r.targetId === sourceId);
  const reusable = (existing.data ?? []).filter((r) => !shownEdges.has(r.id) && between(r));
  const taken = new Set((existing.data ?? []).filter(between).map((r) => r.relationshipTypeId));
  const creatable = (options.data ?? []).filter((o) => !taken.has(o.relationshipTypeId));
  const directions = connectorQuery.data?.directions ?? [];
  // Waits for every answer, because a type looks creatable until the relationships show it is taken.
  const loaded = options.isSuccess && existing.isSuccess && connectorQuery.isSuccess;

  const picks: Pick[] = [
    ...reusable.map((r): Pick => ({ kind: 'reuse', key: `reuse:${r.id}`, relationship: r })),
    ...directions.flatMap((way) => way.choices.map((choice): Pick => ({ kind: 'connector', key: `connector:${way.providerId}:${choice.ownerTypeId}`, way, choice }))),
    ...creatable.map((o): Pick => ({ kind: 'new', key: `new:${o.relationshipTypeId}`, option: o })),
  ];

  const name = (id: string) => objects.get(id)?.name ?? tr('object');
  const typeName = (id: string) => metamodel.objectTypes.find((t) => t.id === id)?.name ?? tr('connector');
  const relType = (id: string) => metamodel.relationshipTypes.find((t) => t.id === id);
  const needsAnswers = (o: Option) => {
    const defs = relType(o.relationshipTypeId)?.attributes ?? [];
    return validateAttributes(defs, Object.fromEntries(defs.map((d) => [d.key, defaultValues(defs)[d.key] ?? null]))).errors.length > 0;
  };

  const create = (o: Option, given: Record<string, unknown>) => {
    const defs = relType(o.relationshipTypeId)?.attributes ?? [];
    const attributes = Object.fromEntries(defs.map((d) => [d.key, given[d.key] ?? null]));
    const { errors } = validateAttributes(defs, attributes);
    if (errors.length) { a.fail(errors[0]!.message, errors); return; }
    void a.run(async () => {
      onCreated(await api.post<ModelRelationship>(`${W}/relationships`, {
        relationshipTypeId: o.relationshipTypeId, sourceId: o.sourceId, targetId: o.targetId, attributes,
      }, { route: 'canvas' }));
    });
  };

  const choose = (p: Pick) => {
    a.clear();
    if (p.kind === 'reuse') onReuse(p.relationship);
    else if (p.kind === 'connector') setStep({ kind: 'connector', way: p.way, choice: p.choice });
    else if (needsAnswers(p.option)) setStep({ kind: 'attributes', option: p.option });
    else create(p.option, defaultValues(relType(p.option.relationshipTypeId)?.attributes ?? []));
  };

  // A drag with only one possible answer asks nothing that it does not have to.
  const alone = !!initialTarget && loaded && picks.length === 1 ? picks[0]! : null;
  const started = useRef(false);
  useEffect(() => {
    if (!alone || started.current) return;
    started.current = true;
    choose(alone);
  }, [alone]); // eslint-disable-line react-hooks/exhaustive-deps

  const failed = options.isError || existing.isError || connectorQuery.isError || !!a.error;
  // Stays out of the way while it finds out whether there is anything to ask. A refusal still needs saying.
  if (initialTarget && !failed && step.kind === 'pick' && (!loaded || alone)) return null;
  const canGoBack = picks.length > 1 || !initialTarget;
  const back = canGoBack ? () => { a.clear(); setStep({ kind: 'pick' }); } : null;

  return (
    <Modal title={tr('Connect {{name}}', { name: name(sourceId) })} onClose={onClose}>
      {step.kind === 'pick' && (
        <>
          {!initialTarget && (
            <Field label={tr('To object')}>
              <select value={targetId} onChange={(e) => setTargetId(e.target.value)} autoFocus>
                <option value="">{tr('Choose…')}</option>
                {placed.filter((id) => id !== sourceId).map((id) => <option key={id} value={id}>{name(id)}</option>)}
              </select>
            </Field>
          )}
          {loaded && picks.length === 0 && (
            <p role="status">
              {tr('This diagram allows no new relationship between {{source}} and {{target}}.', { source: name(sourceId), target: name(targetId) })}{' '}
              {taken.size > 0 ? tr('Those it allows already exist.') : tr('The metamodel and this diagram type do not connect these types.')}
            </p>
          )}
          {loaded && picks.length > 0 && (
            <div className="stack-list connect-choices" role="group" aria-label={tr('Choose a relationship')}>
              {picks.map((p, i) => (
                <button key={p.key} type="button" autoFocus={!!initialTarget && i === 0} disabled={a.busy} onClick={() => choose(p)}>
                  {p.kind === 'reuse' && <>{name(p.relationship.sourceId)} {relType(p.relationship.relationshipTypeId)?.name} {name(p.relationship.targetId)} <span className="muted">{tr('· already in the model')}</span></>}
                  {p.kind === 'new' && <>{name(p.option.sourceId)} {p.option.label} {name(p.option.targetId)}</>}
                  {p.kind === 'connector' && <>{provides(name(p.way.providerId), typeName(p.choice.ownerTypeId), name(p.way.consumerId))} <span className="muted">{tr('· choose or create it next')}</span></>}
                </button>
              ))}
            </div>
          )}
        </>
      )}
      {step.kind === 'attributes' && (
        <AttributesStep
          option={step.option} defs={relType(step.option.relationshipTypeId)?.attributes ?? []} title={`${name(step.option.sourceId)} ${step.option.label} ${name(step.option.targetId)}`}
          fields={a.fields} busy={a.busy} onSubmit={(values) => create(step.option, values)} onBack={back}
        />
      )}
      {step.kind === 'connector' && (
        <ConnectorStep
          way={step.way} choice={step.choice} metamodel={metamodel} name={name} shownConnectors={shownConnectors}
          fields={a.fields} busy={a.busy} onBack={back}
          onExisting={(line, object) => onConnector(line, object)}
          onUse={(object) => void a.run(async () => {
            const { way, choice } = step;
            const r = await api.post<ModelRelationship>(`${W}/relationships`, {
              relationshipTypeId: choice.consumerRelationshipTypeId,
              sourceId: choice.consumerConnectorIsSource ? object.id : way.consumerId,
              targetId: choice.consumerConnectorIsSource ? way.consumerId : object.id,
              attributes: {},
            }, { route: 'canvas' });
            onConnector({ id: r.id, objectId: object.id, sourceId: way.providerId, targetId: way.consumerId }, object);
          })}
          onCreate={(objectTypeId, objectName, attributes) => {
            const defs = metamodel.objectTypes.find((t) => t.id === objectTypeId)?.attributes ?? [];
            const errors = [
              ...(objectName.trim() ? [] : [{ field: 'name', message: tr('Enter a name') }]),
              ...validateAttributes(defs, attributes).errors,
            ];
            if (errors.length) { a.fail(errors[0]!.message, errors); return; }
            void a.run(async () => {
              const made = await api.post<{ object: ModelObject; line: ConnectorLine }>(`${W}/connectors`, {
                objectTypeId, name: objectName.trim(), attributes, domainId: defaultDomainId,
                providerId: step.way.providerId, consumerId: step.way.consumerId,
              }, { route: 'canvas' });
              onConnector(made.line, made.object);
            });
          }}
        />
      )}
      <ErrorMessage error={a.error ?? options.error ?? connectorQuery.error} />
      <div className="row"><button type="button" onClick={onClose}>{tr('Cancel')}</button></div>
    </Modal>
  );
}

/** A new relationship whose required attributes only a person can fill in. */
function AttributesStep({ option, defs, title, fields, busy, onSubmit, onBack }: {
  option: Option; defs: Parameters<typeof AttributeForm>[0]['defs']; title: string;
  fields: { field: string; message: string }[]; busy: boolean;
  onSubmit: (values: Record<string, unknown>) => void; onBack: (() => void) | null;
}) {
  const [values, setValues] = useState<Record<string, unknown>>(() => defaultValues(defs));
  useEffect(() => { setValues(defaultValues(defs)); }, [option.relationshipTypeId]); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <form onSubmit={(e) => { e.preventDefault(); onSubmit(values); }} noValidate>
      <p role="status">{title}</p>
      <AttributeForm defs={defs} values={values} onChange={setValues} errors={fields} />
      <div className="row">
        <button className="primary" disabled={busy}>{tr('Connect')}</button>
        {onBack && <button type="button" onClick={onBack}>{tr('Back')}</button>}
      </div>
    </form>
  );
}

/**
 * Configures a line through a connector type (3.24): one already joining the two, one the provider has
 * that the consumer starts to use, or a new one, named here with its attributes.
 */
function ConnectorStep({ way, choice, metamodel, name, shownConnectors, fields, busy, onBack, onExisting, onUse, onCreate }: {
  way: ConnectorDirection; choice: ConnectorChoice; metamodel: Metamodel; name: (id: string) => string; shownConnectors: ReadonlySet<string>;
  fields: { field: string; message: string }[]; busy: boolean; onBack: (() => void) | null;
  onExisting: (line: ConnectorLine, object: ModelObject) => void;
  onUse: (object: ModelObject) => void;
  onCreate: (objectTypeId: string, name: string, attributes: Record<string, unknown>) => void;
}) {
  const owner = metamodel.objectTypes.find((t) => t.id === choice.ownerTypeId);
  const kinds = new Set(metamodel.objectTypes.filter((t) => isOrUnder(metamodel, t.id, choice.ownerTypeId)).map((t) => t.id));
  const joined = way.existing.filter((e) => !e.shown && !shownConnectors.has(e.line.id) && kinds.has(e.object.objectTypeId));
  const available = way.available.filter((o) => kinds.has(o.objectTypeId));
  const [typeId, setTypeId] = useState(choice.creatableTypeIds[0] ?? '');
  const type = metamodel.objectTypes.find((t) => t.id === typeId);
  const [objectName, setObjectName] = useState('');
  const [values, setValues] = useState<Record<string, unknown>>(() => defaultValues(type?.attributes ?? []));
  useEffect(() => { setValues(defaultValues(type?.attributes ?? [])); }, [typeId]); // eslint-disable-line react-hooks/exhaustive-deps
  const plural = (owner?.pluralName ?? tr('connectors')).toLowerCase();
  const submit = () => {
    const defs = type?.attributes ?? [];
    onCreate(typeId, objectName, Object.fromEntries(defs.map((d) => [d.key, values[d.key] ?? null])));
  };
  return (
    <div className="stack">
      <p role="status"><strong>{provides(name(way.providerId), owner?.name ?? tr('connector'), name(way.consumerId))}</strong></p>
      {joined.length > 0 && (
        <section className="stack-list" aria-label={tr('Already connecting them')}>
          <h3>{tr('Already connecting them')}</h3>
          {joined.map((e) => <button key={e.line.id} type="button" disabled={busy} onClick={() => onExisting(e.line, e.object)}>{e.object.name}</button>)}
        </section>
      )}
      {available.length > 0 && (
        <section className="stack-list" aria-label={tr('Other {{items}} of {{name}}', { items: plural, name: name(way.providerId) })}>
          <h3>{tr('Other {{items}} of {{name}}', { items: plural, name: name(way.providerId) })}</h3>
          {available.map((o) => <button key={o.id} type="button" disabled={busy} onClick={() => onUse(o)}>{o.name}</button>)}
        </section>
      )}
      <form className="stack" onSubmit={(e) => { e.preventDefault(); submit(); }} noValidate aria-label={tr('New {{type}}', { type: owner?.name ?? tr('connector') })}>
        <h3>{tr('New {{type}}', { type: owner?.name ?? tr('connector') })}</h3>
        {choice.creatableTypeIds.length > 1 && (
          <Field label={tr('Type')}>
            <select value={typeId} onChange={(e) => setTypeId(e.target.value)}>
              {choice.creatableTypeIds.map((id) => <option key={id} value={id}>{metamodel.objectTypes.find((t) => t.id === id)?.name}</option>)}
            </select>
          </Field>
        )}
        <Field label={tr('Name (required)')} error={fields.find((f) => f.field === 'name')?.message}>
          <input value={objectName} onChange={(e) => setObjectName(e.target.value)} autoFocus={joined.length === 0 && available.length === 0} />
        </Field>
        {type && type.attributes.length > 0 && <AttributeForm defs={type.attributes} values={values} onChange={setValues} errors={fields} />}
        <div className="row">
          <button className="primary" disabled={busy}>{tr('Create and connect')}</button>
          {onBack && <button type="button" onClick={onBack}>{tr('Back')}</button>}
        </div>
      </form>
    </div>
  );
}

const isOrUnder = (m: Metamodel, typeId: string, ancestorId: string) => {
  for (let at: string | null | undefined = typeId; at; at = m.objectTypes.find((t) => t.id === at)?.parentTypeId) if (at === ancestorId) return true;
  return false;
};
