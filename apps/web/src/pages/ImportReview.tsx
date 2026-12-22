import { carriesChange, connectorOf, objectTypeOf, type AttributeDef, type MergeChange, type Metamodel, type ObjectType } from '@flow-ea/shared';
import { describeCalculation } from '../components/CalculationFields';
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Disclosure, Swatch } from '../components/ui';
import { tr } from '../i18n';
import { attributeTypeLabel, cardinalityLabel, layoutLabel, rendererLabel, shapeLabel } from '../labels';
import { diagramTypesOf, relationshipsOf, typeTree, type TreeNode } from './metamodelNavigation';
import { markOf, previewCounts, previewMarks, touchedTypes, typeTouched, type Mark, type PreviewMarks } from './importPreview';

/** What the server says importing a file would do (1.16), with the metamodel as it would be, unless the file would be refused. */
export interface ImportPreview { changes: MergeChange[]; unchanged: number; problem: { message: string } | null; after: Metamodel | null }

function kindLabel(kind: MergeChange['kind']) {
  switch (kind) {
    case 'root': return tr('Root type');
    case 'objectType': return tr('Object type');
    case 'attribute': return tr('Attribute');
    case 'status': return tr('Status');
    case 'relationshipType': return tr('Relationship type');
    case 'diagramType': return tr('Diagram type');
  }
}

function fieldLabel(field: string): string {
  const labels: Record<string, () => string> = {
    name: () => tr('Name'), pluralName: () => tr('Plural name'), description: () => tr('Description'), icon: () => tr('Icon'),
    colour: () => tr('Colour'), shape: () => tr('Shape'), parent: () => tr('Parent type'), parentTypeId: () => tr('Parent type'), hotkey: () => tr('Hotkey'),
    connector: () => tr('Drawn as a connector'), carriesChange: () => tr('Carries change'), excludes: () => tr('Switched off'), rootExcludes: () => tr('Switched off'),
    type: () => tr('Type'), required: () => tr('Required'), unique: () => tr('Unique'), defaultValue: () => tr('Default'),
    options: () => tr('Options'), unit: () => tr('Unit'), calculation: () => tr('Calculation'), targetType: () => tr('Refers to'), targetObjectTypeId: () => tr('Refers to'), inverseName: () => tr('Inverse name'), direction: () => tr('Direction'),
    cardinality: () => tr('Cardinality'), lineStyle: () => tr('Line style'), containment: () => tr('Containment'),
    dataModel: () => tr('Data model ends'), bundle: () => tr('Bundle lines'), renderer: () => tr('View'),
    defaultLayout: () => tr('Default layout'), showLegend: () => tr('Legend'), objectTypes: () => tr('Object types'), objectTypeIds: () => tr('Object types'),
    sourceTypeId: () => tr('Source type'), targetTypeId: () => tr('Target type'),
  };
  return labels[field]?.() ?? field;
}

const NO_MARKS: PreviewMarks = { added: new Set(), changed: new Map() };

const MarkBadge = ({ mark }: { mark: Mark }) => (mark === 'new'
  ? <span className="badge">{tr('New')}</span>
  : mark === 'changed' ? <span className="badge badge-changed">{tr('Changed')}</span> : null);

/** The settings a change alters, to read beside an item marked changed. */
function ChangedFields({ marks, id }: { marks: PreviewMarks; id: string }) {
  const fields = marks.changed.get(id);
  return fields ? <span className="muted"> {tr('Changes: {{fields}}', { fields: fields.map(fieldLabel).join(', ') })}</span> : null;
}

/**
 * What a file would change, to confirm before it applies (1.16): the metamodel as it would be, explored like the
 * Metamodel page with what is new or changed marked, and every change listed item by item beneath.
 */
export function ImportReview({ pending, before, busy, onConfirm, onCancel }: {
  pending: { name: string; preview: ImportPreview }; before: Metamodel; busy: boolean; onConfirm: () => void; onCancel: () => void;
}) {
  const { changes, unchanged, problem, after } = pending.preview;
  const marks = useMemo(() => (after ? previewMarks(before, after) : null), [before, after]);
  const counts = after && marks ? previewCounts(after, marks) : null;
  // Into an empty metamodel everything is new, which the summary says once rather than a badge on every item.
  const shownMarks = marks && before.objectTypes.length === 0 ? NO_MARKS : marks;
  const title = tr('Changes from {{file}}', { file: pending.name });
  // It opens below the list and the buttons, so bring it into view.
  const ref = useRef<HTMLElement>(null);
  useEffect(() => { ref.current?.scrollIntoView({ block: 'start', behavior: 'smooth' }); }, [pending]);
  return (
    <section ref={ref} className="item import-review" aria-label={title}>
      <header className="row">
        <h3>{title}</h3>
        <span className="spacer" />
        <button className="primary" disabled={busy || !!problem || changes.length === 0} onClick={onConfirm}>{tr('Import these changes')}</button>
        <button onClick={onCancel}>{tr('Cancel')}</button>
      </header>
      {problem && <p className="error" role="alert">{tr('This file cannot be imported: {{reason}}', { reason: problem.message })}</p>}
      {changes.length === 0 && <p>{tr('The metamodel already matches this file, so there is nothing to import.')}</p>}
      {counts && changes.length > 0 && (
        <ul className="inline import-summary">
          {counts.objectTypes > 0 && <li>{tr('{{count, number}} new object types', { count: counts.objectTypes })}</li>}
          {counts.relationshipTypes > 0 && <li>{tr('{{count, number}} new relationship types', { count: counts.relationshipTypes })}</li>}
          {counts.diagramTypes > 0 && <li>{tr('{{count, number}} new diagram types', { count: counts.diagramTypes })}</li>}
          {counts.other > 0 && <li>{tr('{{count, number}} other additions and changes', { count: counts.other })}</li>}
        </ul>
      )}
      <p className="muted">
        {unchanged > 0 && <>{tr('{{count, number}} items in the file already match and stay as they are.', { count: unchanged })} </>}
        {tr('Nothing that the file leaves out is deleted.')}
      </p>
      {after && shownMarks && changes.length > 0 && <PreviewExplorer before={before} after={after} marks={shownMarks} />}
      {changes.length > 0 && (
        <details open={!after}>
          <summary>{tr('Every change, item by item ({{total, number}})', { total: changes.length })}</summary>
          <table>
            <thead><tr><th>{tr('Change')}</th><th>{tr('Item')}</th><th>{tr('Name')}</th><th>{tr('What changes')}</th></tr></thead>
            <tbody>
              {changes.map((c, i) => (
                <tr key={i}>
                  <td>{c.action === 'add' ? tr('Add') : tr('Update')}</td>
                  <td>{kindLabel(c.kind)}</td>
                  <td>
                    {c.owner && <span className="muted">{c.owner} › </span>}
                    {c.kind === 'relationshipType' ? `${c.source} ${c.name} ${c.target}` : c.name}
                  </td>
                  <td>{c.fields.map(fieldLabel).join(', ')}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </details>
      )}
    </section>
  );
}

type Shown = { view: 'type'; id: string } | { view: 'diagrams' };

/** The metamodel after the import, read-only: types with their subtypes on the left, and the chosen one or the diagram types on the right. */
function PreviewExplorer({ before, after, marks }: { before: Metamodel; after: Metamodel; marks: PreviewMarks }) {
  // Merging into a metamodel that already has types starts on what changes, which is all there is to see in an empty one.
  const [onlyChanges, setOnlyChanges] = useState(before.objectTypes.length > 0);
  const listed = onlyChanges ? touchedTypes(after, marks) : after.objectTypes;
  const tree = typeTree(listed);
  const firstTouched = typeTree(touchedTypes(after, marks))[0]?.type.id;
  const [shown, setShown] = useState<Shown>(() => (firstTouched ? { view: 'type', id: firstTouched }
    : after.objectTypes.length ? { view: 'type', id: tree[0]?.type.id ?? after.root.id } : { view: 'diagrams' }));
  const [open, setOpen] = useState<ReadonlySet<string>>(new Set());
  const pick = (id: string) => {
    // Choosing a type from anywhere, such as a relationship, opens the parents that lead to it.
    const parents: string[] = [];
    for (let at = after.objectTypes.find((t) => t.id === id)?.parentTypeId; at; at = after.objectTypes.find((t) => t.id === at)?.parentTypeId) parents.push(at);
    if (onlyChanges && !listed.some((t) => t.id === id) && id !== after.root.id) setOnlyChanges(false);
    setOpen((prev) => new Set([...prev, ...parents]));
    setShown({ view: 'type', id });
  };
  const toggle = (id: string) => setOpen((prev) => { const next = new Set(prev); if (!next.delete(id)) next.add(id); return next; });
  const selected = shown.view === 'type' ? objectTypeOf(after, shown.id) : undefined;
  const diagramsMarked = after.diagramTypes.some((d) => markOf(marks, d.id));
  return (
    <div className="import-explorer">
      <nav className="import-tree" aria-label={tr('The metamodel after importing')}>
        {before.objectTypes.length > 0 && (
          <label className="check"><input type="checkbox" checked={onlyChanges} onChange={(e) => setOnlyChanges(e.target.checked)} /> {tr('Only what changes')}</label>
        )}
        <ul className="mm-branches">
          <PreviewNode t={after.root} marks={marks} m={after} selected={shown.view === 'type' && shown.id === after.root.id} onPick={pick} note={tr('every type')} />
        </ul>
        <ul className="mm-branches">
          {tree.map((n) => <PreviewBranch key={n.type.id} node={n} m={after} marks={marks} shown={shown} open={open} onToggle={toggle} onPick={pick} />)}
        </ul>
        <ul className="mm-branches mm-other">
          <li className={`mm-node${shown.view === 'diagrams' ? ' is-selected' : ''}`}>
            <span className="mm-toggle" />
            <button className="link mm-pick" aria-current={shown.view === 'diagrams' ? 'true' : undefined} onClick={() => setShown({ view: 'diagrams' })}>
              {tr('Diagram types')} <span className="muted">{after.diagramTypes.length}</span>
              {diagramsMarked && <span className="mm-dot" aria-hidden />}
            </button>
          </li>
        </ul>
      </nav>
      <div className="import-detail">
        {selected && <TypePreview key={selected.id} t={selected} m={after} marks={marks} onPick={pick} />}
        {shown.view === 'diagrams' && <DiagramTypesPreview m={after} marks={marks} onPick={pick} />}
      </div>
    </div>
  );
}

function PreviewNode({ t, m, marks, selected, onPick, note, children, toggle }: {
  t: ObjectType; m: Metamodel; marks: PreviewMarks; selected: boolean; onPick: (id: string) => void; note?: string; children?: ReactNode; toggle?: ReactNode;
}) {
  const mark = markOf(marks, t.id);
  // A type that is itself unchanged, but whose attributes, statuses or relationships change, gets a dot.
  const within = !mark && typeTouched(m, marks, t);
  return (
    <li>
      <div className={`mm-node${selected ? ' is-selected' : ''}`}>
        {toggle ?? <span className="mm-toggle" />}
        <button className="link mm-pick" aria-current={selected ? 'true' : undefined} onClick={() => onPick(t.id)}>
          <Swatch colour={t.colour} /> <span className="mm-node-name">{t.name}</span>
          {note && <span className="muted"> {note}</span>}
          {' '}<MarkBadge mark={mark} />
          {within && <span className="mm-dot" title={tr('Something it defines changes')} />}
        </button>
      </div>
      {children}
    </li>
  );
}

function PreviewBranch({ node, m, marks, shown, open, onToggle, onPick }: {
  node: TreeNode; m: Metamodel; marks: PreviewMarks; shown: Shown; open: ReadonlySet<string>; onToggle: (id: string) => void; onPick: (id: string) => void;
}) {
  const { type: t, children } = node;
  const expanded = open.has(t.id);
  const toggle = children.length > 0
    ? <button className="link mm-toggle" aria-expanded={expanded} aria-label={expanded ? tr('Collapse {{name}}', { name: t.name }) : tr('Expand {{name}}', { name: t.name })} onClick={() => onToggle(t.id)}><Disclosure open={expanded} /></button>
    : undefined;
  return (
    <PreviewNode t={t} m={m} marks={marks} selected={shown.view === 'type' && shown.id === t.id} onPick={onPick} toggle={toggle}>
      {expanded && children.length > 0 && (
        <ul>{children.map((c) => <PreviewBranch key={c.type.id} node={c} m={m} marks={marks} shown={shown} open={open} onToggle={onToggle} onPick={onPick} />)}</ul>
      )}
    </PreviewNode>
  );
}

/** One type as it would be: what the Metamodel page shows about it, read-only, with what is new or changed marked. */
function TypePreview({ t, m, marks, onPick }: { t: ObjectType; m: Metamodel; marks: PreviewMarks; onPick: (id: string) => void }) {
  const isRoot = t.id === m.root.id;
  const name = (id: string) => objectTypeOf(m, id)?.name ?? '';
  const typeLink = (id: string) => {
    const other = objectTypeOf(m, id);
    return <button className="link" onClick={() => onPick(id)}>{other && <Swatch colour={other.colour} />} {name(id)}</button>;
  };
  const subtypes = m.objectTypes.filter((x) => (isRoot ? !x.parentTypeId : x.parentTypeId === t.id)).sort((x, y) => x.name.localeCompare(y.name));
  const relationships = relationshipsOf(m, t.id);
  const diagrams = diagramTypesOf(m, t.id);
  const connector = isRoot ? null : connectorOf(m, t.id);
  const relationshipName = (id: string) => m.relationshipTypes.find((r) => r.id === id)?.name ?? '';
  return (
    <article aria-labelledby="import-type">
      <h4 id="import-type" className="import-type-title"><Swatch colour={t.colour} /> {t.name} <MarkBadge mark={markOf(marks, t.id)} /></h4>
      <ChangedFields marks={marks} id={t.id} />
      {isRoot && <p className="muted">{tr('The root type. Every type without a parent inherits what is defined here.')}</p>}
      {t.parentTypeId && <p>{tr('Specialises')} {typeLink(t.parentTypeId)}</p>}
      {t.description && <p>{t.description}</p>}
      {!isRoot && <p className="muted">{[t.pluralName, shapeLabel(t.shape), t.hotkey && tr('canvas key {{key}}', { key: t.hotkey.toUpperCase() }), carriesChange(m.objectTypes, t.id) && tr('initiatives (carries change)')].filter(Boolean).join(' · ')}</p>}
      {connector && (
        <p>{tr('Drawn as a line from the {{provider}} at “{{providerRelationship}}” to each {{consumer}} at “{{consumerRelationship}}”, rather than as a card.', {
          provider: name(connector.provider.endTypeId), providerRelationship: relationshipName(connector.provider.relationshipTypeId),
          consumer: name(connector.consumer.endTypeId), consumerRelationship: relationshipName(connector.consumer.relationshipTypeId),
        })}</p>
      )}

      {subtypes.length > 0 && <>
        <h5>{isRoot ? tr('Types that inherit from it directly ({{total, number}})', { total: subtypes.length }) : tr('Subtypes ({{total, number}})', { total: subtypes.length })}</h5>
        <ul className="inline">{subtypes.map((x) => <li key={x.id}>{typeLink(x.id)} <MarkBadge mark={markOf(marks, x.id)} /></li>)}</ul>
      </>}

      <h5>{tr('Attributes')}</h5>
      <AttributeRows attributes={t.attributes} m={m} marks={marks} />

      <h5>{tr('Statuses')}</h5>
      {t.statuses.length === 0
        ? <p className="muted">{tr('No statuses yet.')}</p>
        : <ul className="inline">{t.statuses.map((s) => (
          <li key={s.id}><Swatch colour={s.colour} /> {s.name} {!s.inheritedFrom && <MarkBadge mark={markOf(marks, s.id)} />}</li>
        ))}</ul>}
      {t.statuses[0]?.inheritedFrom && <p className="muted">{tr('From {{name}}', { name: name(t.statuses[0].inheritedFrom) })}</p>}

      <h5>{tr('Relationships ({{total, number}})', { total: relationships.length })}</h5>
      {relationships.length === 0 && <p className="muted">{tr('No relationships yet.')}</p>}
      <ul className="plain">
        {relationships.map((row) => (
          <li key={row.relationship.id} className="row">
            <span aria-hidden>{row.direction === 'out' ? '→' : '←'}</span> <strong>{row.verb}</strong> {typeLink(row.otherTypeId)}
            {row.cardinality !== 'many_to_many' && <span className="muted">{cardinalityLabel(row.cardinality)}</span>}
            {row.inheritedFrom && <span className="muted">{tr('from {{name}}', { name: name(row.inheritedFrom) })}</span>}
            <MarkBadge mark={markOf(marks, row.relationship.id)} />
            <ChangedFields marks={marks} id={row.relationship.id} />
          </li>
        ))}
      </ul>

      {!isRoot && <>
        <h5>{tr('Diagram types ({{total, number}})', { total: diagrams.length })}</h5>
        {diagrams.length > 0
          ? <ul className="inline">{diagrams.map((d) => <li key={d.id}>{d.name} <MarkBadge mark={markOf(marks, d.id)} /></li>)}</ul>
          : <p className="muted">{tr('No diagram type can show this yet.')}</p>}
      </>}
    </article>
  );
}

function AttributeRows({ attributes, m, marks }: { attributes: AttributeDef[]; m: Metamodel; marks: PreviewMarks }) {
  const name = (id: string | null) => (id ? objectTypeOf(m, id)?.name ?? '' : '');
  if (attributes.length === 0) return <p className="muted">{tr('No attributes yet.')}</p>;
  return (
    <table>
      <thead><tr><th>{tr('Name')}</th><th>{tr('Type')}</th><th>{tr('Rules')}</th></tr></thead>
      <tbody>
        {attributes.map((x) => (
          <tr key={x.id}>
            <td>
              {x.name}{x.inheritedFrom && <span className="muted"> · {tr('from {{name}}', { name: name(x.inheritedFrom) })}</span>}
              {!x.inheritedFrom && <> <MarkBadge mark={markOf(marks, x.id)} /><ChangedFields marks={marks} id={x.id} /></>}
            </td>
            <td>{attributeTypeLabel(x.type)}{x.options.length > 0 && `: ${x.options.join(', ')}`}{x.targetObjectTypeId && `: ${name(x.targetObjectTypeId)}`}{x.unit && `: ${x.unit}`}{x.calculation && `: ${describeCalculation(m, x.calculation)}`}</td>
            <td>{[x.required && tr('Required'), x.unique && tr('Unique'), x.defaultValue !== null && tr('Default {{value}}', { value: JSON.stringify(x.defaultValue) })].filter(Boolean).join(', ')}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function DiagramTypesPreview({ m, marks, onPick }: { m: Metamodel; marks: PreviewMarks; onPick: (id: string) => void }) {
  if (m.diagramTypes.length === 0) return <p className="muted">{tr('No diagram types yet.')}</p>;
  return (
    <>
      <h4>{tr('Diagram types')}</h4>
      <ul className="plain">
        {m.diagramTypes.map((d) => (
          <li key={d.id} className="mm-item import-diagram">
            <div><strong>{d.name}</strong> <MarkBadge mark={markOf(marks, d.id)} /><ChangedFields marks={marks} id={d.id} /></div>
            {d.description && <div>{d.description}</div>}
            <div className="muted">{rendererLabel(d.renderer)} · {tr('{{layout}} layout', { layout: layoutLabel(d.defaultLayout) })}</div>
            <ul className="inline">
              {d.objectTypeIds.map((id) => {
                const t = objectTypeOf(m, id);
                return t ? <li key={id}><button className="link" onClick={() => onPick(id)}><Swatch colour={t.colour} /> {t.name}</button></li> : null;
              })}
            </ul>
          </li>
        ))}
      </ul>
    </>
  );
}
