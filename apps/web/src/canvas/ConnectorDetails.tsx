import { type ConnectorLine, type Metamodel } from '@flow-ea/shared';
import { useEffect, useState } from 'react';
import type { ModelObject } from '../session';
import { ObjectDetails } from './DetailsPanel';
import { tr } from '../i18n';

/**
 * The details of a connector line (3.24): the fact sheet of the object it stands for, or with several
 * bundled between the same two cards, a list to choose from. Removing offers the three meanings of
 * 3.27: from this diagram, the consumer no longer using it, or the object itself.
 */
export function ConnectorDetails({ lines, objects, metamodel, canEdit, canRemove = canEdit, onSaved, onRemove, onStopUsing, onDelete, onExplode }: {
  lines: ConnectorLine[];
  objects: ReadonlyMap<string, ModelObject>;
  metamodel: Metamodel;
  /** Whether the model can change. A read-only model still lets lines come off the diagram (canRemove, 15.19). */
  canEdit: boolean;
  canRemove?: boolean;
  onSaved: (o: ModelObject) => void;
  onRemove: (lineIds: string[]) => void;
  onStopUsing: (line: ConnectorLine) => void;
  onDelete: (objectId: string) => void;
  onExplode: (objectId: string) => void;
}) {
  const [chosen, setChosen] = useState<string | null>(lines.length === 1 ? lines[0]!.id : null);
  useEffect(() => { setChosen(lines.length === 1 ? lines[0]!.id : null); }, [lines]);
  const name = (id: string) => objects.get(id)?.name ?? tr('object');
  const line = lines.find((l) => l.id === chosen);
  const object = line && objects.get(line.objectId);
  const type = object && metamodel.objectTypes.find((t) => t.id === object.objectTypeId);
  const first = lines[0];

  if (line && object && type) {
    return (
      <div className="stack">
        {lines.length > 1 && <button type="button" className="link" onClick={() => setChosen(null)}>{tr('Back to all {{total, number}}', { total: lines.length })}</button>}
        <p className="muted">{tr('{{provider}} provides it to {{consumer}}.', { provider: name(line.sourceId), consumer: name(line.targetId) })}</p>
        <ObjectDetails
          key={object.id} object={object} type={type} metamodel={metamodel} canEdit={canEdit} canRemove={canRemove} onSaved={onSaved}
          onRemove={() => onRemove([line.id])} onDelete={() => onDelete(object.id)}
          actions={(
            <div className="row">
              <button type="button" onClick={() => onExplode(object.id)} title={tr('Open a diagram of this connector with everything it relates to')}>{tr('Explode')}</button>
              {canEdit && <button type="button" onClick={() => onStopUsing(line)}>{tr('Stop {{name}} using it', { name: name(line.targetId) })}</button>}
            </div>
          )}
        />
      </div>
    );
  }
  if (!first) return null;
  const typeName = (o: ModelObject | undefined) => metamodel.objectTypes.find((t) => t.id === o?.objectTypeId)?.name ?? '';
  return (
    <div className="stack">
      <h3>{tr('{{count, number}} connectors', { count: lines.length })}</h3>
      <p className="muted">{tr('From {{source}} to {{target}}.', { source: name(first.sourceId), target: name(first.targetId) })}</p>
      <ul className="plain connector-list">
        {lines.map((l) => {
          const o = objects.get(l.objectId);
          return (
            <li key={l.id}>
              <button type="button" className="link" onClick={() => setChosen(l.id)}>{o?.name ?? tr('Connector')}</button> <span className="muted">{typeName(o)}</span>
              <span className="row">
                <button type="button" onClick={() => onExplode(l.objectId)}>{tr('Explode')}</button>
                {canRemove && <button type="button" onClick={() => onRemove([l.id])}>{tr('Remove from diagram')}</button>}
              </span>
            </li>
          );
        })}
      </ul>
      {canRemove && <div className="row"><button type="button" onClick={() => onRemove(lines.map((l) => l.id))}>{tr('Remove all from diagram')}</button></div>}
    </div>
  );
}
