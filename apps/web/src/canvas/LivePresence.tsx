import { ViewportPortal, useReactFlow, useViewport } from '@xyflow/react';
import { Fragment } from 'react';
import type { LiveOther } from './useLive';
import { tr } from '../i18n';

/**
 * Other people on this diagram (N4): their cursors, what they have selected, and cards they are
 * dragging, drawn in diagram coordinates so they line up at any zoom. Nothing here is saved.
 */
export function LivePresence({ others }: { others: ReadonlyMap<string, LiveOther> }) {
  const flow = useReactFlow();
  const { zoom } = useViewport();
  const boxOf = (id: string) => {
    const n = flow.getInternalNode(id);
    if (!n) return null;
    const { x, y } = n.internals.positionAbsolute;
    return { x, y, width: n.measured.width ?? n.width ?? 0, height: n.measured.height ?? n.height ?? 0 };
  };
  return (
    <ViewportPortal>
      {[...others.values()].map(({ person, state }) => {
        if (!state) return null;
        const style = { '--who': person.colour } as React.CSSProperties;
        return (
          <Fragment key={person.clientId}>
            {state.selection.map((id) => {
              const b = boxOf(id);
              return b && <div key={id} className="live-selection" style={{ ...style, transform: `translate(${b.x - 4}px, ${b.y - 4}px)`, width: b.width + 8, height: b.height + 8 }} aria-hidden />;
            })}
            {state.dragging.map((g) => {
              const b = boxOf(g.objectId);
              return b && (
                <div key={g.objectId} className="live-ghost" style={{ ...style, transform: `translate(${g.x}px, ${g.y}px)`, width: b.width, height: b.height }} aria-hidden>
                  <span style={{ transform: `scale(${1 / zoom})` }}>{person.name}</span>
                </div>
              );
            })}
            {state.cursor && (
              <div className="live-cursor" style={{ ...style, transform: `translate(${state.cursor.x}px, ${state.cursor.y}px) scale(${1 / zoom})` }} aria-hidden>
                <svg width="16" height="20" viewBox="0 0 16 20"><path d="M1 1 L1 16 L5 12 L8 19 L11 18 L8 11 L14 11 Z" /></svg>
                <span>{person.name}</span>
              </div>
            )}
          </Fragment>
        );
      })}
    </ViewportPortal>
  );
}

/** Who else has this diagram open, as initials in their colours. */
export function LivePeople({ others, connected }: { others: ReadonlyMap<string, LiveOther>; connected: boolean }) {
  const people = [...new Map([...others.values()].map((o) => [o.person.userId, o.person])).values()];
  return (
    <span className="live-people" role="status" aria-label={connected ? tr('{{count}} other people here', { count: people.length }) : tr('Reconnecting')}>
      {!connected && <span className="muted" title={tr('Changes by others will show once this reconnects')}>{tr('Reconnecting…')}</span>}
      {people.map((p) => (
        <span key={p.userId} className="live-person" style={{ background: p.colour }} title={p.name}>
          {p.name.split(/\s+/).map((w) => w[0]).join('').slice(0, 2).toUpperCase()}
        </span>
      ))}
    </span>
  );
}
