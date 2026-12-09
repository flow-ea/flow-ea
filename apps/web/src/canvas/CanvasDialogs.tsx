import { familyOf, type ConnectorLine, type ContainmentChoice, type DiagramOpInput, type Metamodel, type ObjectType } from '@flow-ea/shared';
import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { api } from '../api';
import { Modal } from '../components/Modal';
import { ErrorMessage } from '../components/ui';
import { useSession, type ModelObject, type ModelRelationship } from '../session';
import { tr } from '../i18n';

/** Offers the object types allowed right now, for Shift+N (16.1). */
export function ChooseTypeDialog({ types, onChoose, onClose }: { types: ObjectType[]; onChoose: (t: ObjectType) => void; onClose: () => void }) {
  return (
    <Modal title={tr('Create which type of object?')} onClose={onClose}>
      <div className="stack-list">
        {types.map((t, i) => (
          <button key={t.id} autoFocus={i === 0} onClick={() => onChoose(t)}>{t.name}{t.hotkey && <span className="muted"> · {tr('press {{key}}', { key: t.hotkey.toUpperCase() })}</span>}</button>
        ))}
        {types.length === 0 && <p className="muted">{tr('This diagram cannot take any new objects yet.')}</p>}
      </div>
      <div className="row"><button onClick={onClose}>{tr('Cancel')}</button></div>
    </Modal>
  );
}

interface Related { objects: ModelObject[]; relationships: ModelRelationship[]; truncated: boolean; connectors: ConnectorLine[]; connectorObjects: ModelObject[] }

/** Adds the directly connected objects you leave ticked to the canvas (3.7). */
export function ShowRelatedDialog({ objectId, objectName, diagramId, metamodel, placed, shownEdges, shownConnectors, at, onAdd, onClose }: {
  objectId: string; objectName: string; diagramId: string; metamodel: Metamodel;
  placed: ReadonlySet<string>; shownEdges: ReadonlySet<string>; shownConnectors: ReadonlySet<string>; at: { x: number; y: number };
  onAdd: (ops: DiagramOpInput[], objects: ModelObject[], relationships: ModelRelationship[], lines: ConnectorLine[], lineObjects: ModelObject[]) => void; onClose: () => void;
}) {
  const { W } = useSession();
  const [unticked, setUnticked] = useState<ReadonlySet<string>>(new Set());
  const related = useQuery({
    queryKey: ['related', W, diagramId, objectId],
    queryFn: () => api.get<Related>(`${W}/diagrams/${diagramId}/related?objectId=${objectId}`),
    gcTime: 0,
  });
  const typeName = (id: string) => metamodel.objectTypes.find((t) => t.id === id)?.name ?? '';
  const newObjects = (related.data?.objects ?? []).filter((o) => !placed.has(o.id));
  const ticked = newObjects.filter((o) => !unticked.has(o.id));
  // A relationship can only be drawn once both of its ends will be on the diagram.
  const onDiagram = new Set([...placed, ...ticked.map((o) => o.id)]);
  const newEdges = (related.data?.relationships ?? []).filter((r) => !shownEdges.has(r.id) && onDiagram.has(r.sourceId) && onDiagram.has(r.targetId));
  // Connector lines count as relationships here (2.18), and come with both of their ends.
  const newLines = (related.data?.connectors ?? []).filter((l) => !shownConnectors.has(l.id) && onDiagram.has(l.sourceId) && onDiagram.has(l.targetId));
  const tick = (objects: { id: string }[], on: boolean) => {
    const next = new Set(unticked);
    for (const o of objects) { if (on) next.delete(o.id); else next.add(o.id); }
    setUnticked(next);
  };
  const add = () => {
    // In a column beside the object, so they arrive readable and can be tidied with auto layout.
    const ops: DiagramOpInput[] = ticked.map((o, row) => ({ op: 'place_object', objectId: o.id, x: at.x + 300, y: at.y + row * 130, autoEdges: false }));
    ops.push(...newEdges.map((r): DiagramOpInput => ({ op: 'place_edge', relationshipId: r.id })));
    ops.push(...newLines.map((l): DiagramOpInput => ({ op: 'place_connector', relationshipId: l.id })));
    onAdd(ops, ticked, newEdges, newLines, related.data?.connectorObjects ?? []);
  };
  return (
    <Modal title={tr('Show what relates to {{name}}', { name: objectName })} onClose={onClose}>
      <ErrorMessage error={related.error} />
      {related.data && (
        <>
          {newObjects.length === 0 && newEdges.length === 0 && newLines.length === 0
            ? <p className="muted">{tr('Nothing related to {{name}} is left to add to this diagram.', { name: objectName })}</p>
            : <h3>{tr('{{objects}} and {{relationships}} to add', { objects: tr('{{count, number}} objects', { count: ticked.length }), relationships: tr('{{count, number}} relationships', { count: newEdges.length + newLines.length }) })}</h3>}
          {newObjects.length > 0 && (
            <div className="related-list">
              <label className="check">
                <input type="checkbox" checked={ticked.length === newObjects.length} ref={(el) => { if (el) el.indeterminate = ticked.length > 0 && ticked.length < newObjects.length; }} onChange={(e) => tick(newObjects, e.target.checked)} />
                <strong>{tr('All')}</strong>
              </label>
              <ul className="plain">
                {newObjects.map((o) => (
                  <li key={o.id}>
                    <label className="check">
                      <input type="checkbox" checked={!unticked.has(o.id)} onChange={(e) => tick([o], e.target.checked)} />
                      <span>{o.name} <span className="muted">{typeName(o.objectTypeId)}</span></span>
                    </label>
                  </li>
                ))}
              </ul>
            </div>
          )}
          {related.data.truncated && <p className="muted">{tr('There are more than can be added at once. Add these, then show related again.')}</p>}
        </>
      )}
      <div className="row">
        <button className="primary" disabled={!related.data || (ticked.length === 0 && newEdges.length === 0 && newLines.length === 0)} onClick={add}>{tr('Add to diagram')}</button>
        <button onClick={onClose}>{tr('Cancel')}</button>
      </div>
    </Modal>
  );
}

export type NestingAnswer = { relationshipTypeId: string | null } | 'cancel';

/** Asks which relationship a nesting means, when the metamodel allows several (2.5). */
export function NestingChoiceDialog({ child, parent, choices, metamodel, onAnswer }: {
  child: ModelObject; parent: ModelObject; choices: ContainmentChoice[]; metamodel: Metamodel; onAnswer: (answer: NestingAnswer) => void;
}) {
  return (
    <Modal title={tr('How is {{child}} related to {{parent}}?', { child: child.name, parent: parent.name })} onClose={() => onAnswer('cancel')}>
      <p>{tr('Several relationship types fit. Choose which one putting {{child}} inside {{parent}} means.', { child: child.name, parent: parent.name })}</p>
      <ul className="plain">
        {choices.map((c) => {
          const name = metamodel.relationshipTypes.find((t) => t.id === c.relationshipTypeId)?.name;
          const [source, target] = c.parentIsSource ? [parent, child] : [child, parent];
          return <li key={c.relationshipTypeId}><button className="primary" onClick={() => onAnswer({ relationshipTypeId: c.relationshipTypeId })}>{source.name} {name} {target.name}</button></li>;
        })}
      </ul>
      <div className="row">
        <button onClick={() => onAnswer('cancel')}>{tr('Cancel')}</button>
      </div>
    </Modal>
  );
}

/**
 * Dragging a card out of the card or boundary holding it asks what that means for the model (2.5, 3.35):
 * keep the relationship, and the card goes back inside, or remove it, and the card stays where it was dropped.
 * Either way the card stays on the diagram. `relationships` describes those that removing archives.
 */
export function TakeOutDialog({ child, parent, relationships, onAnswer }: {
  child: ModelObject; parent: ModelObject; relationships: string[]; onAnswer: (remove: boolean) => void;
}) {
  return (
    <Modal title={tr('Take {{child}} out of {{parent}}?', { child: child.name, parent: parent.name })} onClose={() => onAnswer(false)}>
      {relationships.length > 0 ? (
        <>
          <p>{tr('Taking it out removes this relationship from the model, for everyone:')}</p>
          <ul>{relationships.map((r) => <li key={r}><strong>{r}</strong></li>)}</ul>
          <p className="muted">{tr('An Administrator can restore it from the archive in Settings.')}</p>
        </>
      ) : (
        <p>{tr('No relationship joins them, so taking it out only clears its parent.')}</p>
      )}
      <div className="row">
        <button autoFocus onClick={() => onAnswer(false)}>{tr('Keep the relationship')}</button>
        <button className="danger" onClick={() => onAnswer(true)}>{tr('Remove the relationship')}</button>
      </div>
      <p className="muted">{tr('Keeping it puts {{child}} back inside {{parent}}. Removing it leaves {{child}} on the diagram where you dropped it.', { child: child.name, parent: parent.name })}</p>
    </Modal>
  );
}
