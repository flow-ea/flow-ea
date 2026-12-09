import type { ObjectType } from '@flow-ea/shared';
import { ChevronDown, ChevronRight } from 'lucide-react';
import { useMemo, useState } from 'react';
import { typeTree, typesLeadingToMatches, type TreeNode } from '../pages/metamodelNavigation';
import { iconFor } from './icons';
import { tr } from '../i18n';

export const DRAG_TYPE = 'application/x-flow-ea-type';
export const DRAG_NAME = 'application/x-flow-ea-name';

/**
 * The object types to create from (3.3), with subtypes folded under their parents, because a full
 * metamodel has too many to list. A search opens the parents of the subtypes it names.
 */
export function TypeTree({ types, query, colourOf, name, draggable, onChoose, onDragged }: {
  types: readonly ObjectType[];
  query: string;
  colourOf: (t: ObjectType) => string;
  /** What the new object will be called, if that is known yet. */
  name?: (t: ObjectType) => string | undefined;
  draggable?: boolean;
  onChoose: (t: ObjectType) => void;
  onDragged?: () => void;
}) {
  const tree = useMemo(() => typeTree(types), [types]);
  const matched = useMemo(() => typesLeadingToMatches(tree, query), [tree, query]);
  const [opened, setOpened] = useState<ReadonlySet<string>>(new Set());
  const toggle = (id: string) => {
    const next = new Set(opened);
    if (!next.delete(id)) next.add(id);
    setOpened(next);
  };
  const row = ({ type, children }: TreeNode) => {
    const Icon = iconFor(type.icon);
    const open = opened.has(type.id) || matched.has(type.id);
    const Chevron = open ? ChevronDown : ChevronRight;
    const called = name?.(type);
    return (
      <li key={type.id}>
        <div className="palette-type-row">
          <button
            className="palette-type" draggable={draggable} style={{ '--type-colour': colourOf(type) } as React.CSSProperties}
            title={called ? tr('Create {{name}} as a new {{type}}', { name: called, type: type.name }) : tr('Create a new {{type}}', { type: type.name })} onClick={() => onChoose(type)}
            onDragStart={draggable ? (e) => {
              e.dataTransfer.setData(DRAG_TYPE, type.id);
              if (called) e.dataTransfer.setData(DRAG_NAME, called);
              e.dataTransfer.effectAllowed = 'copy';
            } : undefined}
            onDragEnd={(e) => { if (e.dataTransfer.dropEffect !== 'none') onDragged?.(); }}
          >
            <span className="object-badge" data-shape={type.shape}><Icon size={14} aria-hidden /></span> {type.name}
          </button>
          {children.length > 0 && (
            <button
              type="button" className="palette-expand" aria-expanded={open} title={`${children.length} subtypes`}
              aria-label={open ? tr('Hide subtypes of {{type}}', { type: type.name }) : tr('Show subtypes of {{type}}', { type: type.name })} onClick={() => toggle(type.id)}
            >
              <Chevron size={14} aria-hidden />
            </button>
          )}
        </div>
        {open && children.length > 0 && <ul className="palette-types palette-subtypes">{children.map(row)}</ul>}
      </li>
    );
  };
  return <ul className="palette-types">{tree.map(row)}</ul>;
}
