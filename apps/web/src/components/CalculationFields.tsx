import {
  calculationAttributes, calculationStatuses, calculationSteps, calculationWhereAttributes, CALCULATION_FUNCTIONS, objectTypeOf, stepEnds,
  type Calculation, type CalculationFunction, type CalculationStep, type Metamodel,
} from '@flow-ea/shared';
import { tr } from '../i18n';
import { calculationFunctionLabel } from '../labels';
import { Field } from './ui';

/** A calculation being chosen: what is still to be picked is null. */
export interface CalculationDraft { step: CalculationStep | null; function: CalculationFunction; attributeId: string | null; statusIds: string[]; where: Calculation['where'] }

export const draftOf = (c: Calculation | null | undefined): CalculationDraft =>
  ({ step: c?.path[0] ?? null, function: c?.function ?? 'sum', attributeId: c?.attributeId ?? null, statusIds: c?.statusIds ?? [], where: c?.where ?? null });

/** What is still to be chosen, as a message, or null when the calculation is complete. */
export function missingFrom(d: CalculationDraft): string | null {
  if (!d.step) return tr('Choose a relationship to follow');
  if (d.function !== 'count' && !d.attributeId) return tr('Choose the attribute to use');
  if (d.where && d.where.values.length === 0) return tr('Tick at least one value to count, or choose any value');
  return null;
}

/** The calculation as the API takes it, or null while something is still to be chosen. */
export function calculationOf(d: CalculationDraft): Calculation | null {
  if (missingFrom(d) || !d.step) return null;
  return { path: [d.step], function: d.function, attributeId: d.function === 'count' ? null : d.attributeId, statusIds: d.statusIds, where: d.where };
}

/** A step as people read it from the object, such as "delivers Benefit" or "is delivered by Initiative". */
export function stepLabel(m: Metamodel, step: CalculationStep): string {
  const r = m.relationshipTypes.find((x) => x.id === step.relationshipTypeId);
  if (!r) return '';
  const name = (id: string) => objectTypeOf(m, id)?.name ?? '';
  if (step.direction === 'outgoing') return `${r.name} ${name(r.targetTypeId)}`;
  if (step.direction === 'incoming') return `${r.inverseName} ${name(r.sourceTypeId)}`;
  const ends = stepEnds(m, step).map(name).join(' / ');
  return tr('{{relationship}} {{type}}, either way', { relationship: r.name, type: ends });
}

/** What a calculated attribute works out, in a line, such as "Sum of Value · delivers Benefit · Realised · Kind: Direct". */
export function describeCalculation(m: Metamodel, c: Calculation): string {
  const step = c.path[0]!;
  const all = [m.root, ...m.objectTypes].flatMap((t) => t.attributes);
  const attribute = all.find((a) => a.id === c.attributeId);
  const by = all.find((a) => a.id === c.where?.attributeId);
  const statuses = calculationStatuses(m, step).filter((s) => c.statusIds.includes(s.id)).map((s) => s.name);
  return [
    attribute ? tr('{{function}} of {{attribute}}', { function: calculationFunctionLabel(c.function), attribute: attribute.name }) : calculationFunctionLabel(c.function),
    stepLabel(m, step), [...new Set(statuses)].join(', '), c.where && by ? `${by.name}: ${c.where.values.join(', ')}` : '',
  ].filter(Boolean).join(' · ');
}

/** Chooses what a type's calculated attribute works out (1.28), offering only what the metamodel allows. */
export function CalculationFields({ m, typeId, value, onChange, error }: { m: Metamodel; typeId: string; value: CalculationDraft; onChange: (v: CalculationDraft) => void; error?: string | undefined }) {
  const steps = calculationSteps(m, typeId);
  const key = (s: CalculationStep) => `${s.relationshipTypeId} ${s.direction}`;
  const attributes = value.step ? calculationAttributes(m, value.step, value.function) : [];
  // Subtypes can have statuses of the same name, which are one choice here.
  const statuses = new Map<string, string[]>();
  for (const s of value.step ? calculationStatuses(m, value.step) : []) statuses.set(s.name, [...statuses.get(s.name) ?? [], s.id]);
  const conditions = value.step ? calculationWhereAttributes(m, value.step) : [];
  const by = conditions.find((a) => a.id === value.where?.attributeId);
  const keepAttribute = (step: CalculationStep, fn: CalculationFunction) => (calculationAttributes(m, step, fn).some((a) => a.id === value.attributeId) ? value.attributeId : null);
  if (steps.length === 0) return <p className="muted">{tr('A calculation follows a relationship type, and this type has none yet.')}</p>;
  return (
    <>
      <Field label={tr('Follow')} hint={tr('The relationship from each object to those it is worked out from')} error={error}>
        <select value={value.step ? key(value.step) : ''} onChange={(e) => {
          const step = steps.find((s) => key(s) === e.target.value) ?? null;
          onChange({ ...value, step, attributeId: step ? keepAttribute(step, value.function) : null, statusIds: [], where: step && calculationWhereAttributes(m, step).some((a) => a.id === value.where?.attributeId) ? value.where : null });
        }}>
          <option value="">{tr('Choose…')}</option>
          {steps.map((s) => <option key={key(s)} value={key(s)}>{stepLabel(m, s)}</option>)}
        </select>
      </Field>
      <Field label={tr('Work out')}>
        <select value={value.function} onChange={(e) => {
          const fn = e.target.value as CalculationFunction;
          onChange({ ...value, function: fn, attributeId: value.step ? keepAttribute(value.step, fn) : null });
        }}>
          {CALCULATION_FUNCTIONS.map((f) => <option key={f} value={f}>{calculationFunctionLabel(f)}</option>)}
        </select>
      </Field>
      {value.step && value.function !== 'count' && (
        <Field label={tr('Of attribute')} {...(attributes.length === 0 ? { hint: value.function === 'lowest' || value.function === 'highest' ? tr('Those objects have no number or date attribute.') : tr('Those objects have no number attribute.') } : {})}>
          <select value={value.attributeId ?? ''} disabled={attributes.length === 0} onChange={(e) => onChange({ ...value, attributeId: e.target.value || null })}>
            <option value="">{tr('Choose…')}</option>
            {attributes.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
          </select>
        </Field>
      )}
      {statuses.size > 0 && (
        <fieldset className="checks">
          <legend>{tr('Only with status (all if none is ticked)')}</legend>
          {[...statuses].map(([name, ids]) => (
            <label key={name} className="check">
              <input type="checkbox" checked={ids.some((id) => value.statusIds.includes(id))} onChange={(e) => onChange({ ...value, statusIds: [...value.statusIds.filter((id) => !ids.includes(id)), ...(e.target.checked ? ids : [])] })} />
              {name}
            </label>
          ))}
        </fieldset>
      )}
      {conditions.length > 0 && (
        <Field label={tr('Only where')} hint={tr('Objects with no value for it are left out')}>
          <select value={value.where?.attributeId ?? ''} onChange={(e) => onChange({ ...value, where: e.target.value ? { attributeId: e.target.value, values: [] } : null })}>
            <option value="">{tr('Any value')}</option>
            {conditions.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
          </select>
        </Field>
      )}
      {value.where && by && (
        <fieldset className="checks">
          <legend>{tr('{{attribute}} is one of', { attribute: by.name })}</legend>
          {by.options.map((o) => (
            <label key={o} className="check">
              <input type="checkbox" checked={value.where!.values.includes(o)} onChange={(e) => onChange({ ...value, where: { attributeId: by.id, values: by.options.filter((x) => (x === o ? e.target.checked : value.where!.values.includes(x))) } })} />
              {o}
            </label>
          ))}
        </fieldset>
      )}
    </>
  );
}
