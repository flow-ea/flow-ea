import { containmentChoices, subjectRelationshipChoices, validateAttributes, type DiagramType, type Metamodel, type ObjectType } from '@flow-ea/shared';
import { useState } from 'react';
import { api } from '../api';
import { AttributeForm, defaultValues } from '../components/AttributeForm';
import { Modal } from '../components/Modal';
import { DomainField, DuplicateWarning, ParentField } from '../components/ObjectFields';
import { ErrorMessage, Field, useAction } from '../components/ui';
import { useSession, type ModelObject } from '../session';
import { tr } from '../i18n';

/** Creates an object in the shared model from its generated form (3.3). */
export function NewObjectDialog({ type, initialName, metamodel, subject, inside = null, defaultDomainId, onClose, onCreated, onUseExisting }: {
  type: ObjectType; initialName?: string | undefined; metamodel: Metamodel; subject: ModelObject | null; defaultDomainId: string | null; onClose: () => void; onCreated: (o: ModelObject) => void; onUseExisting: (id: string) => void;
  /** Made inside the subject's boundary, it becomes the subject's child (3.35). */
  inside?: ModelObject | null;
}) {
  const { W } = useSession();
  const [name, setName] = useState(initialName ?? '');
  const [statusId, setStatusId] = useState(type.statuses[0]?.id ?? '');
  const [parentId, setParentId] = useState(inside?.id ?? '');
  const insideChoices = inside ? containmentChoices(metamodel, inside.objectTypeId, type.id) : [];
  const [parentRelationship, setParentRelationship] = useState('');
  const [domainId, setDomainId] = useState(defaultDomainId ?? '');
  const [values, setValues] = useState<Record<string, unknown>>(defaultValues(type.attributes));
  const [subjectChoice, setSubjectChoice] = useState('');
  const a = useAction();
  // Made on a diagram about something, it relates to that something (3.21).
  const choices = subject ? subjectRelationshipChoices(metamodel, subject.objectTypeId, type.id) : [];
  const describe = (c: (typeof choices)[number]) => {
    const verb = metamodel.relationshipTypes.find((t) => t.id === c.relationshipTypeId)?.name;
    return c.subjectIsSource
      ? tr('{{subject}} {{verb}} this {{type}}', { subject: subject?.name, verb, type: type.name })
      : tr('This {{type}} {{verb}} {{subject}}', { subject: subject?.name, verb, type: type.name });
  };
  const chosenRelationship = choices.length === 1 ? choices[0]!.relationshipTypeId : subjectChoice === 'none' ? '' : subjectChoice;
  const submit = () => {
    const attributes = Object.fromEntries(type.attributes.map((d) => [d.key, values[d.key] ?? null]));
    const { errors } = validateAttributes(type.attributes, attributes);
    if (!name.trim()) errors.unshift({ field: 'name', message: tr('Enter a name') });
    if (choices.length > 1 && !subjectChoice) errors.push({ field: 'subjectRelationship', message: tr('Choose how this relates to {{name}}', { name: subject?.name }) });
    if (insideChoices.length > 0 && !parentRelationship) errors.push({ field: 'containmentRelationshipTypeId', message: tr('Choose how this is part of {{name}}', { name: inside?.name }) });
    if (errors.length) { a.fail(errors[0]!.message, errors); return; }
    void a.run(async () => {
      onCreated(await api.post<ModelObject>(
        `${W}/objects`, { objectTypeId: type.id, name: name.trim(), statusId: statusId || null, attributes, parentId: parentId || null, containmentRelationshipTypeId: parentRelationship || null, domainId: domainId || null, ...(subject && chosenRelationship ? { relateTo: { objectId: subject.id, relationshipTypeId: chosenRelationship } } : {}) }, { route: 'canvas' },
      ));
    });
  };
  return (
    <Modal title={tr('New {{type}}', { type: type.name })} onClose={onClose}>
      <form onSubmit={(e) => { e.preventDefault(); submit(); }} noValidate>
        <Field label={tr('Name (required)')} error={a.fields.find((f) => f.field === 'name')?.message}>
          <input value={name} onChange={(e) => setName(e.target.value)} autoFocus />
        </Field>
        <DuplicateWarning typeId={type.id} name={name} onUseExisting={onUseExisting} />
        {type.statuses.length > 0 && (
          <Field label={tr('Status')}>
            <select value={statusId} onChange={(e) => setStatusId(e.target.value)}>
              {type.statuses.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
            </select>
          </Field>
        )}
        {inside ? (
          <>
            <p className="muted">{tr('It goes inside {{name}}, as one of its parts.', { name: inside.name })}</p>
            {insideChoices.length > 0 && (
              <Field label={tr('Part of {{name}} by', { name: inside.name })} hint={tr('Several fit, so choose which applies.')} error={a.fields.find((f) => f.field === 'containmentRelationshipTypeId')?.message}>
                <select value={parentRelationship} onChange={(e) => setParentRelationship(e.target.value)}>
                  <option value="">{tr('Choose…')}</option>
                  {insideChoices.map((c) => {
                    const verb = metamodel.relationshipTypes.find((t) => t.id === c.relationshipTypeId)?.name;
                    return <option key={c.relationshipTypeId} value={c.relationshipTypeId}>{c.parentIsSource ? `${inside.name} ${verb} ${name || type.name}` : `${name || type.name} ${verb} ${inside.name}`}</option>;
                  })}
                </select>
              </Field>
            )}
          </>
        ) : (
          <ParentField metamodel={metamodel} typeId={type.id} value={parentId} onChange={setParentId} relationship={parentRelationship} onRelationship={setParentRelationship} error={a.fields.find((f) => f.field === 'parentId')?.message} />
        )}
        {choices.length === 1 && <p className="muted">{tr('It will be related to the diagram’s subject: {{relationship}}.', { relationship: describe(choices[0]!) })}</p>}
        {choices.length > 1 && (
          <Field label={tr('Relationship to {{name}}', { name: subject?.name })} hint={tr('Several fit, so choose which applies.')} error={a.fields.find((f) => f.field === 'subjectRelationship')?.message}>
            <select value={subjectChoice} onChange={(e) => setSubjectChoice(e.target.value)}>
              <option value="">{tr('Choose…')}</option>
              {choices.map((c) => <option key={c.relationshipTypeId} value={c.relationshipTypeId}>{describe(c)}</option>)}
              <option value="none">{tr('None')}</option>
            </select>
          </Field>
        )}
        <DomainField value={domainId} onChange={setDomainId} />
        <AttributeForm defs={type.attributes} values={values} onChange={setValues} errors={a.fields} />
        <ErrorMessage error={a.error} />
        <div className="row">
          <button className="primary" disabled={a.busy}>{tr('Create and place')}</button>
          <button type="button" onClick={onClose}>{tr('Cancel')}</button>
        </div>
      </form>
    </Modal>
  );
}
