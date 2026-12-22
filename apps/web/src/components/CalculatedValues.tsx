import { objectTypeOf, stepEnds, type CalculatedValue, type CalculationBreakdown, type Metamodel, type ObjectType } from '@flow-ea/shared';
import { useQuery } from '@tanstack/react-query';
import { useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { api } from '../api';
import { formatNumber, pageStatus, tr } from '../i18n';
import { CatalogueTree } from '../pages/CatalogueTree';
import { fromParams, toFilter, toParams, type TypeChoice } from '../pages/catalogueTypes';
import { useSession } from '../session';
import { withUnit } from '../units';
import { describeCalculation } from './CalculationFields';
import { ErrorMessage, Panel } from './ui';

const PAGE_SIZE = 100;
/** The address's name for the calculation whose objects are listed, beside the tree's own choices (4.10). */
const BEHIND = 'behind';

const show = (value: number | string | null, unit: string | null) =>
  (value === null ? tr('No value') : typeof value === 'number' ? withUnit(formatNumber(value), unit) : value);

/** An object's calculated values (2.20), each opening the objects behind it. Shown only where its type has any. */
export function CalculatedValues({ objectId, type, metamodel }: { objectId: string; type: ObjectType; metamodel: Metamodel }) {
  const { W } = useSession();
  const [params, setParams] = useSearchParams();
  const calculated = type.attributes.filter((a) => a.calculation);
  const { data, error } = useQuery({
    queryKey: ['object', W, objectId, 'calculations'],
    queryFn: () => api.get<CalculatedValue[]>(`${W}/objects/${objectId}/calculations`),
    enabled: calculated.length > 0,
  });
  if (calculated.length === 0) return null;
  const open = params.get(BEHIND);
  const opened = data?.find((v) => v.attributeId === open);
  const reached = (attributeId: string) => {
    const c = calculated.find((a) => a.id === attributeId)?.calculation;
    return c ? stepEnds(metamodel, c.path[0]!).map((id) => objectTypeOf(metamodel, id)?.pluralName).join(' / ') : '';
  };
  return (
    <Panel title={tr('Calculated')}>
      <p className="muted">{tr('Worked out from related objects as they are now. Nobody enters these.')}</p>
      <ErrorMessage error={error} />
      <table>
        <thead><tr><th>{tr('Name')}</th><th>{tr('Result')}</th><th>{tr('How')}</th><th><span className="sr-only">{tr('Actions')}</span></th></tr></thead>
        <tbody>
          {data?.map((v) => {
            const calculation = calculated.find((a) => a.id === v.attributeId)?.calculation;
            return (
              <tr key={v.attributeId}>
                <td>{v.name}</td>
                <td>
                  <strong>{show(v.value, v.unit)}</strong>
                  {v.missing > 0 && <div className="muted">{tr('{{missing, number}} of {{total, number}} {{types}} have no value', { missing: v.missing, total: v.objects, types: reached(v.attributeId) })}</div>}
                </td>
                <td className="muted">{calculation && describeCalculation(metamodel, calculation)}</td>
                <td>
                  <button type="button" aria-expanded={open === v.attributeId} aria-label={tr('What is behind {{name}}', { name: v.name })} onClick={() => setParams(open === v.attributeId ? {} : { [BEHIND]: v.attributeId }, { replace: true })}>
                    {open === v.attributeId ? tr('Hide') : tr('What is behind it')}
                  </button>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
      {opened && <Behind key={opened.attributeId} objectId={objectId} calculated={opened} metamodel={metamodel} />}
    </Panel>
  );
}

/** The objects a result was worked out from, those with no value first, and who else counts each one. */
function Behind({ objectId, calculated, metamodel }: { objectId: string; calculated: CalculatedValue; metamodel: Metamodel }) {
  const { W } = useSession();
  const [params, setParams] = useSearchParams();
  const [offset, setOffset] = useState(0);
  const types = metamodel.objectTypes;
  const address = params.toString();
  const choice = useMemo(() => fromParams(types, new URLSearchParams(address)), [types, address]);
  const noTypes = choice.types?.size === 0;
  const query = { ...toFilter(choice), limit: PAGE_SIZE, offset };
  const { data, error } = useQuery({
    queryKey: ['object', W, objectId, 'calculations', calculated.attributeId, query],
    queryFn: () => api.post<CalculationBreakdown>(`${W}/objects/${objectId}/calculations/${calculated.attributeId}`, query),
    enabled: !noTypes,
    placeholderData: (previous) => previous,
  });
  const choose = (c: TypeChoice) => { setOffset(0); setParams([[BEHIND, calculated.attributeId], ...toParams(types, c)], { replace: true }); };
  const usesValue = calculated.function !== 'count';
  const items = noTypes ? [] : data?.items ?? [];
  const total = noTypes ? 0 : data?.total ?? 0;
  const status = (typeId: string, id: string | null) => objectTypeOf(metamodel, typeId)?.statuses.find((s) => s.id === id)?.name ?? '';
  return (
    <section className="behind" aria-label={tr('What is behind {{name}}', { name: calculated.name })}>
      <h3>{tr('What is behind {{name}}', { name: calculated.name })}</h3>
      <div className="mm-workspace">
        <div className="filter-column"><CatalogueTree m={metamodel} choice={choice} onChange={choose} /></div>
        <div className="mm-detail">
          <p className="muted">{tr('Ticking types narrows this list and not the result.')}</p>
          <ErrorMessage error={error} />
          <table>
            <thead><tr><th>{tr('Object')}</th><th>{tr('Type')}</th><th>{tr('Status')}</th>{usesValue && <th>{tr('Value')}</th>}<th>{tr('Also counted by')}</th></tr></thead>
            <tbody>
              {items.map((i) => (
                <tr key={i.id}>
                  <td><Link to={`/objects/${i.id}`}>{i.name}</Link></td>
                  <td>{objectTypeOf(metamodel, i.objectTypeId)?.name}</td>
                  <td>{status(i.objectTypeId, i.statusId)}</td>
                  {usesValue && <td className={i.value === null ? 'muted' : undefined}>{show(i.value, calculated.unit)}</td>}
                  <td>
                    {i.alsoCountedBy.map((o, n) => <span key={o.id}>{n > 0 && ', '}<Link to={`/objects/${o.id}`}>{o.name}</Link></span>)}
                    {i.alsoCountedByTotal > i.alsoCountedBy.length && <span className="muted"> {tr('and {{extra, number}} more', { extra: i.alsoCountedByTotal - i.alsoCountedBy.length })}</span>}
                  </td>
                </tr>
              ))}
              {items.length === 0 && (noTypes || data) && <tr><td colSpan={usesValue ? 5 : 4} className="muted">{choice.types || choice.relationships.size ? tr('Nothing behind it is of the types ticked.') : tr('Nothing is related to it that this counts.')}</td></tr>}
            </tbody>
          </table>
          {total > PAGE_SIZE && (
            <div className="row">
              <button type="button" disabled={offset === 0} onClick={() => setOffset(offset - PAGE_SIZE)}>{tr('Previous')}</button>
              <span>{pageStatus(offset, PAGE_SIZE, total)}</span>
              <button type="button" disabled={offset + PAGE_SIZE >= total} onClick={() => setOffset(offset + PAGE_SIZE)}>{tr('Next')}</button>
            </div>
          )}
        </div>
      </div>
    </section>
  );
}
