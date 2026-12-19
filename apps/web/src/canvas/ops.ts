import { withCallout, withCardAttributes, withLineEnd, withLineLabel, withoutLinesTo, withoutMember, type ConnectorLine, type DiagramOpInput, type DiagramSettings } from '@flow-ea/shared';
import type { ModelRelationship } from '../session';

export interface Placement { x: number; y: number; width: number; height: number }

export interface CanvasLayout {
  elements: ReadonlyMap<string, Placement>;
  edges: ReadonlySet<string>;
  /** Connector lines shown, by the consumer relationship each stands for (3.24). */
  connectors: ReadonlySet<string>;
  settings: DiagramSettings;
}

/**
 * Applies operations to the local copy straight away, so the canvas responds before the server
 * replies. The server remains the authority: it validates the same operations, and a refusal
 * makes the canvas reload.
 */
export function applyLocal(
  state: CanvasLayout,
  ops: DiagramOpInput[],
  relationships: ReadonlyMap<string, ModelRelationship>,
  lines: ReadonlyMap<string, ConnectorLine> = new Map(),
): CanvasLayout {
  const elements = new Map(state.elements);
  const edges = new Set(state.edges);
  const connectors = new Set(state.connectors);
  let settings = state.settings;
  for (const op of ops) {
    switch (op.op) {
      case 'place_object':
        elements.set(op.objectId, { x: op.x, y: op.y, width: op.width ?? 220, height: op.height ?? 100 });
        break;
      case 'move_elements':
        for (const m of op.moves) {
          const e = elements.get(m.objectId);
          if (e) elements.set(m.objectId, { x: m.x, y: m.y, width: m.width ?? e.width, height: m.height ?? e.height });
        }
        break;
      case 'remove_object':
        elements.delete(op.objectId);
        {
          // Off the diagram, it is in no drawn boundary any more (3.39).
          const boundaries = withoutMember(settings.boundaries ?? [], op.objectId);
          if (boundaries !== settings.boundaries) settings = { ...settings, boundaries };
          // And the lines drawn to it go (3.40).
          const drawnLines = withoutLinesTo(settings.drawnLines ?? [], new Set([op.objectId]));
          if (drawnLines !== settings.drawnLines) settings = { ...settings, drawnLines };
        }
        for (const id of [...edges]) {
          const r = relationships.get(id);
          if (r && (r.sourceId === op.objectId || r.targetId === op.objectId)) edges.delete(id);
        }
        for (const id of [...connectors]) {
          const l = lines.get(id);
          if (l && (l.sourceId === op.objectId || l.targetId === op.objectId)) connectors.delete(id);
        }
        break;
      case 'place_connector':
        connectors.add(op.relationshipId);
        break;
      case 'remove_connector':
        connectors.delete(op.relationshipId);
        break;
      case 'place_edge':
        edges.add(op.relationshipId);
        break;
      case 'remove_edge':
        edges.delete(op.relationshipId);
        break;
      case 'update_settings':
        settings = { ...settings, ...op.settings } as DiagramSettings;
        break;
      case 'set_line_end':
        settings = { ...settings, lineEnds: withLineEnd(settings.lineEnds ?? {}, op.line, op.end, op.position) };
        break;
      case 'set_line_label':
        settings = { ...settings, lineLabels: withLineLabel(settings.lineLabels ?? {}, op.line, op.position) };
        break;
      case 'set_card_attributes':
        settings = { ...settings, cardAttributes: withCardAttributes(settings.cardAttributes ?? {}, op.objectId, op.keys) };
        break;
      case 'set_callout':
        settings = { ...settings, callouts: withCallout(settings.callouts ?? {}, op.id, op.callout) };
        break;
    }
  }
  return { elements, edges, connectors, settings };
}
