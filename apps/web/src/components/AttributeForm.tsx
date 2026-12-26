import { storedAttributes, type AttributeDef, type FieldError } from '@flow-ea/shared';
import { useQuery } from '@tanstack/react-query';
import { api } from '../api';
import { useSession, type Member, type ModelObject } from '../session';
import { MarkdownField } from './MarkdownField';
import { Field } from './ui';
import { tr } from '../i18n';

function UserInput({ value, onChange, id }: { value: string; onChange: (v: string) => void; id: string }) {
  const { O } = useSession();
  const { data = [] } = useQuery({ queryKey: ['members', O], queryFn: () => api.get<Member[]>(`${O}/members`) });
  return (
    <select id={id} value={value} onChange={(e) => onChange(e.target.value)}>
      <option value="">{tr('Not set')}</option>
      {data.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}
    </select>
  );
}

function ReferenceInput({ typeId, value, onChange }: { typeId: string; value: string; onChange: (v: string) => void }) {
  const { W } = useSession();
  const { data = [] } = useQuery({
    queryKey: ['objects', W, typeId],
    queryFn: () => api.get<ModelObject[]>(`${W}/objects?objectTypeId=${typeId}&limit=500`),
  });
  // Beyond 500 objects a list is no use, so the current value is shown even if it falls outside it.
  const current = useQuery({
    queryKey: ['object', W, value],
    queryFn: () => api.get<ModelObject>(`${W}/objects/${value}`),
    enabled: !!value && !data.some((o) => o.id === value),
  });
  return (
    <select value={value} onChange={(e) => onChange(e.target.value)}>
      <option value="">{tr('Not set')}</option>
      {current.data && !data.some((o) => o.id === value) && <option value={value}>{current.data.name}</option>}
      {data.map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}
    </select>
  );
}

function Input({ def, value, onChange }: { def: AttributeDef; value: unknown; onChange: (v: unknown) => void }) {
  const text = typeof value === 'string' ? value : '';
  switch (def.type) {
    case 'long_text':
      return <MarkdownField value={text} onChange={onChange} label={def.name} />;
    case 'number':
      return (
        <input
          type="number" step="any" value={typeof value === 'number' ? value : ''}
          onChange={(e) => onChange(e.target.value === '' ? '' : Number(e.target.value))}
        />
      );
    case 'date':
      return <input type="date" value={text} onChange={(e) => onChange(e.target.value)} />;
    case 'boolean':
      return (
        <select value={value === true ? 'yes' : value === false ? 'no' : ''} onChange={(e) => onChange(e.target.value === '' ? '' : e.target.value === 'yes')}>
          <option value="">{tr('Not set')}</option>
          <option value="yes">{tr('Yes')}</option>
          <option value="no">{tr('No')}</option>
        </select>
      );
    case 'url':
      return (
        <span className="row">
          <input type="url" placeholder="https://" value={text} onChange={(e) => onChange(e.target.value)} />
          {/^https?:\/\//i.test(text) && <a href={text} target="_blank" rel="noreferrer noopener" aria-label={tr('Open {{name}}', { name: def.name })}>{tr('Open')}</a>}
        </span>
      );
    case 'single_select':
      return (
        <select value={text} onChange={(e) => onChange(e.target.value)}>
          <option value="">{tr('Not set')}</option>
          {def.options.map((o) => <option key={o}>{o}</option>)}
        </select>
      );
    case 'multi_select': {
      const selected = Array.isArray(value) ? (value as string[]) : [];
      return (
        <span className="checks">
          {def.options.map((o) => (
            <label key={o} className="check">
              <input
                type="checkbox" checked={selected.includes(o)}
                onChange={(e) => onChange(e.target.checked ? [...selected, o] : selected.filter((x) => x !== o))}
              />
              {o}
            </label>
          ))}
        </span>
      );
    }
    case 'user':
      return <UserInput id={def.key} value={text} onChange={onChange} />;
    case 'reference':
      return <ReferenceInput typeId={def.targetObjectTypeId!} value={text} onChange={onChange} />;
    default:
      return <input type="text" value={text} onChange={(e) => onChange(e.target.value)} />;
  }
}

/** The form generated from a type's attributes (1.2, 2.1), without those that are calculated (1.28), and with any unit (1.27). */
export { Input as AttributeInput };

export function AttributeForm({ defs, values, onChange, errors, disabled }: {
  defs: AttributeDef[];
  values: Record<string, unknown>;
  onChange: (values: Record<string, unknown>) => void;
  errors: FieldError[];
  disabled?: boolean;
}) {
  return (
    <fieldset className="attributes" disabled={disabled}>
      {storedAttributes(defs).map((def) => (
        <Field key={def.id} label={`${def.name}${def.unit ? ` (${def.unit})` : ''}${def.required ? ' (required)' : ''}`} error={errors.find((e) => e.field === def.key)?.message}>
          <Input def={def} value={values[def.key]} onChange={(v) => onChange({ ...values, [def.key]: v })} />
        </Field>
      ))}
    </fieldset>
  );
}

/** Starting values for a new item: each attribute's default. */
export const defaultValues = (defs: AttributeDef[]) =>
  Object.fromEntries(defs.filter((d) => d.defaultValue !== null).map((d) => [d.key, d.defaultValue]));
