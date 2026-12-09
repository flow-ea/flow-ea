import { isConnectorType, placeableTypeIds, type DiagramType, type Metamodel, type ObjectType } from '@flow-ea/shared';
import { Search, SquareDashed } from 'lucide-react';
import { useMemo } from 'react';
import { tr } from '../i18n';
import { TypeTree } from './TypeTree';

export { DRAG_NAME, DRAG_TYPE } from './TypeTree';
export const DRAG_OBJECT = 'application/x-flow-ea-object';

/**
 * What can be added here: the object types to create from, which this diagram permits (3.2, 3.3), and a
 * way into the objects that exist already (3.4). Finding existing objects happens in the browse dialog,
 * so the panel stays short. Draw adds what belongs to this diagram alone, such as a boundary (3.39).
 */
export function Palette({ metamodel, diagramType, subjectTypeId, placed, colourOf, cardTypes, onNew, onBrowse, drawing, onDraw }: {
  metamodel: Metamodel;
  diagramType: DiagramType;
  subjectTypeId: string | null;
  placed: ReadonlyMap<string, string>;
  colourOf: (t: ObjectType) => string;
  /** Connector types this diagram draws as cards (3.38). */
  cardTypes: ReadonlySet<string>;
  /** Null while the model is read-only, when only what exists can be added (15.19). */
  onNew: ((t: ObjectType) => void) | null;
  onBrowse: () => void;
  /** Whether a boundary is being drawn, which the Draw section starts and stops (3.39). */
  drawing: boolean;
  onDraw: (on: boolean) => void;
}) {
  const placeable = useMemo(
    () => placeableTypeIds(metamodel, diagramType, subjectTypeId, new Set(placed.values())),
    [metamodel, diagramType, subjectTypeId, placed],
  );
  // A connector type is made by drawing a line between two cards, not as a card (3.24), unless this diagram draws it as cards (3.38).
  const asCard = (id: string) => !isConnectorType(metamodel, id) || cardTypes.has(id);
  const types = metamodel.objectTypes.filter((t) => placeable.has(t.id) && asCard(t.id));
  const waiting = metamodel.objectTypes.filter((t) => diagramType.objectTypeIds.includes(t.id) && !placeable.has(t.id) && asCard(t.id));
  return (
    <div className="palette">
      <button type="button" className="palette-browse" onClick={onBrowse}><Search size={14} aria-hidden /> {tr('Add existing…')}</button>
      {onNew ? (
        <>
          <h3>{tr('Create new')}</h3>
          {types.length === 0 && <p className="muted">{tr('Nothing can be added yet. This diagram type or subject has no connected object types in the metamodel.')}</p>}
          <TypeTree types={types} query="" colourOf={colourOf} draggable onChoose={onNew} />
          {waiting.length > 0 && (
            <p className="muted hint">{tr('Available once something connected is on the diagram: {{types}}.', { types: waiting.map((t) => t.name).join(', ') })}</p>
          )}
        </>
      ) : (
        <p className="muted hint">{tr('The model is read-only, so this diagram can only show what is already in it.')}</p>
      )}
      <h3>{tr('Draw')}</h3>
      <button
        type="button" className="palette-draw" aria-pressed={drawing} onClick={() => onDraw(!drawing)}
        title={tr('Drag out a boundary on the canvas. It belongs to this diagram only and is not in the model')}
      >
        <SquareDashed size={14} aria-hidden /> {tr('Boundary')}
      </button>
    </div>
  );
}
