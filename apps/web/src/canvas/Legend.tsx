import type { Metamodel, ObjectType } from '@flow-ea/shared';
import { FloatingPanel, type PanelLayout } from './FloatingPanel';
import { tr } from '../i18n';

/** What is on this diagram (3.11). Overlays join it when they arrive. */
export function Legend({ layout, metamodel, objectTypeIds, relationshipTypeIds, colourOf }: {
  layout: PanelLayout; metamodel: Metamodel; objectTypeIds: ReadonlySet<string>; relationshipTypeIds: ReadonlySet<string>; colourOf: (t: ObjectType) => string;
}) {
  const types = metamodel.objectTypes.filter((t) => objectTypeIds.has(t.id));
  const rels = metamodel.relationshipTypes.filter((r) => relationshipTypeIds.has(r.id));
  if (types.length === 0 && rels.length === 0) return null;
  return (
    <FloatingPanel id="legend" name={tr('legend')} layout={layout} className="legend" aria-label={tr('Legend')}>
      <h3>{tr('Legend')}</h3>
      <ul>
        {types.map((t) => <li key={t.id}><span className="legend-swatch" data-shape={t.shape} style={{ background: colourOf(t) }} aria-hidden /> {t.name}</li>)}
        {rels.map((r) => (
          <li key={r.id}>
            <svg width="28" height="10" aria-hidden><line x1="1" y1="5" x2="27" y2="5" stroke="var(--edge)" strokeWidth="1.6" strokeDasharray={r.lineStyle === 'dashed' ? '7 5' : r.lineStyle === 'dotted' ? '2 4' : undefined} /></svg>
            {' '}{r.name}
          </li>
        ))}
      </ul>
    </FloatingPanel>
  );
}
