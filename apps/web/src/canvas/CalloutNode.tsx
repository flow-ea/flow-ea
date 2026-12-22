import { CALLOUT_TEXT_MAX } from '@flow-ea/shared';
import { NodeToolbar, Position, useInternalNode, type Node, type NodeProps } from '@xyflow/react';
import { Pencil, Trash2 } from 'lucide-react';
import { memo, useContext, useId, useState } from 'react';
import { tr } from '../i18n';
import { CanvasActionsContext } from './ObjectNode';

/** What one callout shows (3.43): an attribute's name and current value, or a note typed in. */
export interface CalloutView { id: string; label: string; value: string; attribute?: string | undefined; text?: string | undefined }
/** An attribute a callout can show for one object, with its current value as the card would write it. */
export interface CalloutChoice { key: string; name: string; value: string }
/** What a callout holds, without its place. */
export type CalloutContent = { attribute: string } | { text: string };

export interface CalloutNodeData extends Record<string, unknown> {
  view: CalloutView;
  choices: CalloutChoice[];
  objectName: string;
  /** The card's size, to draw the dotted line back to it. */
  card: { width: number; height: number };
  canEdit: boolean;
}
export type CalloutFlowNode = Node<CalloutNodeData, 'callout'>;

const clamp = (v: number, low: number, high: number) => Math.min(Math.max(v, low), high);

/**
 * A callout beside a card, on this diagram only (3.43). It is a child of the card's node, so it moves
 * with the card, and its position is its place from the card's top left corner. A dotted line runs
 * from the nearest point of the card's edge to it.
 */
function CalloutNodeView({ id, data, selected }: NodeProps<CalloutFlowNode>) {
  const actions = useContext(CanvasActionsContext)!;
  const self = useInternalNode<CalloutFlowNode>(id);
  const [editing, setEditing] = useState(false);
  const { view, choices, card, canEdit, objectName } = data;
  // In the callout's own coordinates, the card's box starts at minus its position.
  const at = self?.position ?? { x: 0, y: 0 };
  const width = self?.measured.width ?? 0;
  const height = self?.measured.height ?? 0;
  const centre = { x: width / 2, y: height / 2 };
  const edge = { x: clamp(centre.x, -at.x, -at.x + card.width), y: clamp(centre.y, -at.y, -at.y + card.height) };
  const overlaps = edge.x === centre.x && edge.y === centre.y;
  return (
    <>
      {canEdit && (
        <NodeToolbar position={Position.Top} isVisible={selected && !editing} className="context-toolbar" aria-label={tr('Actions for this callout')}>
          <button onClick={() => setEditing(true)} title={tr('Change what this callout shows')}><Pencil size={15} aria-hidden /> {tr('Edit')}</button>
          <button onClick={() => actions.removeCallout(id)} title={tr('Delete this callout')}><Trash2 size={15} aria-hidden /> {tr('Delete')}</button>
        </NodeToolbar>
      )}
      {canEdit && editing && (
        <NodeToolbar position={Position.Top} isVisible className="callout-toolbar-form">
          <CalloutForm
            objectName={objectName} choices={choices} initial={view}
            onSave={(content) => { actions.updateCallout(id, content); setEditing(false); }} onCancel={() => setEditing(false)}
          />
        </NodeToolbar>
      )}
      {!overlaps && width > 0 && (
        <svg className="callout-line" width="1" height="1" aria-hidden>
          <line x1={edge.x} y1={edge.y} x2={centre.x} y2={centre.y} />
          <circle cx={edge.x} cy={edge.y} r={3.5} stroke="none" />
        </svg>
      )}
      <div className="callout" data-note={view.text !== undefined || undefined}>
        <div className="callout-label">{view.label}</div>
        <div className="callout-value">{view.value}</div>
      </div>
    </>
  );
}

export const CalloutNode = memo(CalloutNodeView);

/**
 * Chooses what a callout shows (3.43): one of the object's attributes, or a note typed in, which is
 * kept with the diagram and not in the model. Used to add one from a card's toolbar and to change one.
 */
export function CalloutForm({ objectName, choices, initial, onSave, onCancel }: {
  objectName: string;
  choices: readonly CalloutChoice[];
  initial?: Pick<CalloutView, 'attribute' | 'text'>;
  onSave: (content: CalloutContent) => void;
  onCancel: () => void;
}) {
  const [mode, setMode] = useState<'attribute' | 'text'>(initial?.text !== undefined || choices.length === 0 ? 'text' : 'attribute');
  const [attribute, setAttribute] = useState(initial?.attribute ?? choices[0]?.key ?? '');
  const [text, setText] = useState(initial?.text ?? '');
  const name = useId();
  const ready = mode === 'attribute' ? choices.some((c) => c.key === attribute) : text.trim().length > 0;
  return (
    <form
      className="callout-form nodrag nowheel" aria-label={initial ? tr('Change a callout on {{name}}', { name: objectName }) : tr('Add a callout to {{name}}', { name: objectName })}
      onSubmit={(e) => { e.preventDefault(); if (ready) onSave(mode === 'attribute' ? { attribute } : { text: text.trim() }); }}
      onKeyDown={(e) => { if (e.key === 'Escape') { e.stopPropagation(); onCancel(); } }}
    >
      <div className="callout-modes" role="group" aria-label={tr('The callout shows')}>
        <button type="button" aria-pressed={mode === 'attribute'} disabled={choices.length === 0} onClick={() => setMode('attribute')}>{tr('Attribute')}</button>
        <button type="button" aria-pressed={mode === 'text'} onClick={() => setMode('text')}>{tr('Note')}</button>
      </div>
      {mode === 'attribute' ? (
        <fieldset className="callout-choices">
          <legend className="sr-only">{tr('Attribute')}</legend>
          {choices.map((c) => (
            <label key={c.key} data-checked={c.key === attribute || undefined}>
              <input type="radio" name={name} value={c.key} checked={c.key === attribute} onChange={() => setAttribute(c.key)} />
              <span className="callout-choice-name">{c.name}</span>
              <span className="muted callout-choice-value">{c.value}</span>
            </label>
          ))}
        </fieldset>
      ) : (
        <label className="callout-text">
          <span className="sr-only">{tr('Note')}</span>
          <textarea value={text} onChange={(e) => setText(e.target.value)} maxLength={CALLOUT_TEXT_MAX} rows={3} autoFocus />
        </label>
      )}
      <p className="muted">{mode === 'attribute' ? tr('Shows the object’s current value, which changes with it.') : tr('Kept on this diagram only. It is not part of the model.')}</p>
      <div className="callout-form-actions">
        <button type="submit" className="primary" disabled={!ready}>{initial ? tr('Save') : tr('Add callout')}</button>
        <button type="button" onClick={onCancel}>{tr('Cancel')}</button>
      </div>
    </form>
  );
}
