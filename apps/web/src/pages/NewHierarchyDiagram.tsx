import { HIERARCHY_MAX_DEPTH, hierarchicalRelationshipTypes, hierarchyRootTypeIds, isConnectorType, type Metamodel, objectTypeOf } from '@flow-ea/shared';
import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { api } from '../api';
import { Modal } from '../components/Modal';
import { DomainField } from '../components/ObjectFields';
import { ErrorMessage, Field, useAction } from '../components/ui';
import { useDebounced } from '../lib/debounce';
import { useSession, type ModelObject } from '../session';
import { tr } from '../i18n';

/** How many root objects are listed for each search. */
const LISTED = 50;

/**
 * Draws a containment diagram from a hierarchy in the model (3.30): chosen root objects, with their
 * descendants down to a depth nested inside them.
 */
export function NewHierarchyDiagram({ metamodel, onClose }: { metamodel: Metamodel; onClose: () => void }) {
  const { W } = useSession();
  const navigate = useNavigate();
  const a = useAction();
  const types = metamodel.diagramTypes.filter((t) => t.renderer === 'graph');
  const [name, setName] = useState('');
  const [diagramTypeId, setDiagramTypeId] = useState(types[0]?.id ?? '');
  const [hierarchyKey, setHierarchyKey] = useState('');
  const [domainId, setDomainId] = useState('');
  const [depth, setDepth] = useState('2');
  const [q, setQ] = useState('');
  const [showAll, setShowAll] = useState(false);
  const debouncedQ = useDebounced(q);
  const [picked, setPicked] = useState<ReadonlyMap<string, ModelObject>>(new Map());
  const [leftOut, setLeftOut] = useState<{ id: string; count: number } | null>(null);

  const diagramType = types.find((t) => t.id === diagramTypeId);
  const typeName = (id: string) => objectTypeOf(metamodel, id)?.name ?? '';
  // Either end can be the outer card, because a type joined to itself cannot say which is meant.
  const hierarchies = (diagramType ? hierarchicalRelationshipTypes(metamodel, diagramType) : []).flatMap((r) => [
    { key: `${r.id}:source`, type: r, parentIsSource: true, label: `${typeName(r.sourceTypeId)} ${r.name} ${typeName(r.targetTypeId)}` },
    { key: `${r.id}:target`, type: r, parentIsSource: false, label: `${typeName(r.targetTypeId)} ${r.inverseName} ${typeName(r.sourceTypeId)}` },
  ]);
  const hierarchy = hierarchies.find((h) => h.key === hierarchyKey) ?? hierarchies[0];
  const rootTypeIds = diagramType && hierarchy
    ? [...hierarchyRootTypeIds(metamodel, diagramType, hierarchy.type, hierarchy.parentIsSource)].filter((t) => !isConnectorType(metamodel, t))
    : [];
  const canBeRoot = new Set(rootTypeIds);
  const roots = [...picked.values()].filter((o) => canBeRoot.has(o.objectTypeId));

  const found = useQuery({
    queryKey: ['objects', W, 'hierarchy-roots', hierarchy?.key, showAll, rootTypeIds, debouncedQ],
    // Unless asked for everything, only the tops of the hierarchy: objects that are not at the child's end of this relationship.
    queryFn: () => api.post<{ items: ModelObject[] }>(`${W}/objects/query`, {
      objectTypeIds: rootTypeIds,
      ...(showAll ? {} : { related: { relationshipTypeId: hierarchy!.type.id, direction: hierarchy!.parentIsSource ? 'incoming' : 'outgoing', none: true } }),
      // One more than is listed, to tell whether there are more.
      ...(debouncedQ ? { q: debouncedQ } : {}), sort: 'name', limit: LISTED + 1,
    }),
    enabled: rootTypeIds.length > 0,
  });
  const toggle = (objects: ModelObject[], on: boolean) => {
    const next = new Map(picked);
    for (const o of objects) { if (on) next.set(o.id, o); else next.delete(o.id); }
    setPicked(next);
  };
  // Listed by name, and ticking moves nothing (3.30). Roots ticked under another search stay above, also by name.
  const listed = (found.data?.items ?? []).slice(0, LISTED);
  const more = (found.data?.items.length ?? 0) > LISTED;
  const listedIds = new Set(listed.map((o) => o.id));
  const chosenElsewhere = roots.filter((o) => !listedIds.has(o.id)).sort((x, y) => x.name.localeCompare(y.name));
  const tickedListed = listed.filter((o) => picked.has(o.id)).length;
  const check = (o: ModelObject) => (
    <label key={o.id} className="check">
      <input type="checkbox" checked={picked.has(o.id)} onChange={(e) => toggle([o], e.target.checked)} /> {o.name}
    </label>
  );
  const levels = Number(depth);
  const depthIsValid = Number.isInteger(levels) && levels >= 1 && levels <= HIERARCHY_MAX_DEPTH;

  if (leftOut) {
    return (
      <Modal title={tr('New hierarchy diagram')} onClose={onClose}>
        <p className="notice" role="status">{tr('The diagram was created, without {{count, number}} objects that {{type}} diagrams cannot show, or anything beneath them.', { count: leftOut.count, type: diagramType?.name })}</p>
        <div className="row"><button className="primary" onClick={() => navigate(`/diagrams/${leftOut.id}`)}>{tr('Open diagram')}</button></div>
      </Modal>
    );
  }

  return (
    <Modal title={tr('New hierarchy diagram')} onClose={onClose}>
      <form noValidate onSubmit={(e) => {
        e.preventDefault();
        if (!hierarchy) return;
        void a.run(async () => {
          const d = await api.post<{ id: string; hierarchyLeftOut: number }>(`${W}/diagrams`, {
            name, diagramTypeId, domainId: domainId || null,
            hierarchy: { rootObjectIds: roots.map((o) => o.id), relationshipTypeId: hierarchy.type.id, parentIsSource: hierarchy.parentIsSource, depth: levels },
          });
          if (d.hierarchyLeftOut > 0) setLeftOut({ id: d.id, count: d.hierarchyLeftOut });
          else navigate(`/diagrams/${d.id}`);
        });
      }}>
        <Field label={tr('Name')} error={a.fields.find((f) => f.field === 'name')?.message}><input value={name} onChange={(e) => setName(e.target.value)} autoFocus /></Field>
        <Field label={tr('Diagram type')}>
          <select value={diagramTypeId} onChange={(e) => { setDiagramTypeId(e.target.value); setPicked(new Map()); }}>
            {types.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
          </select>
        </Field>
        {hierarchy ? (
          <>
            <Field label={tr('Hierarchy')} hint={tr('Read it as: the outer card, the relationship, then the card inside it.')}>
              <select value={hierarchy.key} onChange={(e) => { setHierarchyKey(e.target.value); setPicked(new Map()); }}>
                {hierarchies.map((h) => <option key={h.key} value={h.key}>{h.label}</option>)}
              </select>
            </Field>
            <Field label={tr('Depth')} hint={tr('Levels of children to draw inside each root, from 1 to {{max}}.', { max: HIERARCHY_MAX_DEPTH })}>
              <input type="number" min={1} max={HIERARCHY_MAX_DEPTH} value={depth} onChange={(e) => setDepth(e.target.value)} />
            </Field>
            <Field label={tr('Find root objects')} {...(showAll ? {} : { hint: tr('Only objects with no parent in this hierarchy are listed.') })}><input type="search" value={q} onChange={(e) => setQ(e.target.value)} /></Field>
            <label className="check"><input type="checkbox" checked={showAll} onChange={(e) => setShowAll(e.target.checked)} /> {tr('Show all objects')}</label>
            {chosenElsewhere.length > 0 && (
              <div className="checks" role="group" aria-label={tr('Chosen')}>
                <span className="hint">{tr('Chosen:')}</span>
                {chosenElsewhere.map(check)}
              </div>
            )}
            {listed.length > 0 && (
              <label className="check">
                <input
                  type="checkbox" checked={tickedListed === listed.length}
                  ref={(el) => { if (el) el.indeterminate = tickedListed > 0 && tickedListed < listed.length; }}
                  onChange={(e) => toggle(listed, e.target.checked)}
                />
                <strong>{tr('Select all')}</strong>
              </label>
            )}
            <div className="checks" role="group" aria-label={tr('Root objects')}>
              {listed.map(check)}
            </div>
            {more && <p className="hint">{tr('Showing the first {{n, number}}. Search to narrow them down.', { n: LISTED })}</p>}
            {found.isSuccess && listed.length === 0 && roots.length === 0 && <p className="hint">{tr('No objects found.')}</p>}
          </>
        ) : (
          <p className="notice">{tr('{{type}} diagrams have no hierarchy to draw. That needs a relationship type with containment on that joins an object type to itself, and an Administrator can add one in Metamodel.', { type: diagramType?.name ?? tr('These') })}</p>
        )}
        <DomainField value={domainId} onChange={setDomainId} />
        <ErrorMessage error={a.error} />
        <div className="row">
          <button className="primary" disabled={a.busy || !hierarchy || roots.length === 0 || !depthIsValid}>{tr('Create diagram')}</button>
          <button type="button" onClick={onClose}>{tr('Cancel')}</button>
        </div>
      </form>
    </Modal>
  );
}
