import type { Metamodel } from '@flow-ea/shared';
import { useQuery } from '@tanstack/react-query';
import { useEffect, useMemo, useRef, useState } from 'react';
import { api } from '../api';
import { formatNumber, tr } from '../i18n';
import { typeTree, type TreeNode } from '../pages/metamodelNavigation';
import { useSession } from '../session';
import { Modal } from './Modal';
import { ErrorMessage, Field, Swatch, useAction } from './ui';

/** What a new subject diagram would place round its subject (3.31), from `GET …/objects/:id/subject-preview`. */
export interface SubjectPreview { children: number; neighbours: { objectTypeId: string; count: number }[]; leftOut: number }

export function useSubjectPreview(objectId: string, diagramTypeId: string) {
  const { W } = useSession();
  return useQuery({
    queryKey: ['subject-preview', W, objectId, diagramTypeId],
    queryFn: () => api.get<SubjectPreview>(`${W}/objects/${objectId}/subject-preview?diagramTypeId=${diagramTypeId}`),
    enabled: !!objectId && !!diagramTypeId,
  });
}

const below = (n: TreeNode): string[] => [n.type.id, ...n.children.flatMap(below)];

/**
 * The object types of a new subject diagram's neighbours, with how many of each it would place, to
 * tick or untick before it is created (3.31). Subtypes sit under their parents, and unticking a type
 * unticks its subtypes. Children are drawn whatever is ticked, so they are only counted.
 */
export function SubjectTypesPicker({ preview, excluded, onChange }: {
  preview: SubjectPreview; excluded: ReadonlySet<string>; onChange: (excluded: Set<string>) => void;
}) {
  const { M } = useSession();
  const mm = useQuery({ queryKey: ['metamodel', M], queryFn: () => api.get<Metamodel>(M) });
  const counts = useMemo(() => new Map(preview.neighbours.map((n) => [n.objectTypeId, n.count])), [preview]);
  const tree = useMemo(() => typeTree((mm.data?.objectTypes ?? []).filter((t) => counts.has(t.id))), [mm.data, counts]);
  const all = preview.neighbours.map((n) => n.objectTypeId);
  const placing = preview.neighbours.filter((n) => !excluded.has(n.objectTypeId)).reduce((sum, n) => sum + n.count, 0);
  const row = (n: TreeNode) => {
    const ids = below(n);
    const total = ids.reduce((sum, id) => sum + (counts.get(id) ?? 0), 0);
    const ticked = ids.filter((id) => !excluded.has(id)).length;
    return (
      <li key={n.type.id}>
        <label className="check">
          <input
            type="checkbox" checked={ticked === ids.length}
            ref={(el) => { if (el) el.indeterminate = ticked > 0 && ticked < ids.length; }}
            onChange={(e) => {
              const next = new Set(excluded);
              for (const id of ids) if (e.target.checked) next.delete(id); else next.add(id);
              onChange(next);
            }}
          />
          <Swatch colour={n.type.colour} /> {n.type.name} <span className="muted">{formatNumber(total)}</span>
        </label>
        {n.children.length > 0 && <ul className="checklist subject-types-sub">{n.children.map(row)}</ul>}
      </li>
    );
  };
  return (
    <fieldset className="subject-types">
      <legend>{tr('What to draw round it')}</legend>
      {preview.neighbours.length === 0
        ? <p className="muted">{tr('Nothing else relates to it that this diagram type can show.')}</p>
        : (
          <>
            <p className="muted">{tr('Its children are drawn inside its boundary. Untick the object types to leave out around it. You can still add them later.')}</p>
            <div className="row">
              <button type="button" onClick={() => onChange(new Set())}>{tr('Tick all')}</button>
              <button type="button" onClick={() => onChange(new Set(all))}>{tr('Untick all')}</button>
            </div>
            <ul className="checklist">{tree.map(row)}</ul>
          </>
        )}
      <p className="muted">
        {tr('Inside: {{children}}. Around it: {{placing}}.', { children: formatNumber(preview.children), placing: formatNumber(placing) })}
        {preview.leftOut > 0 && ` ${tr('This diagram type cannot show {{leftOut}} other related objects.', { leftOut: formatNumber(preview.leftOut) })}`}
      </p>
    </fieldset>
  );
}

/**
 * Creating an object's subject diagram from drill-down (3.9), the object page, or exploding a
 * connector (3.25): the diagram type, when several could show it, and which neighbours' types to
 * draw, all ticked at first. With one type and nothing to choose among, it creates straight away.
 */
export function SubjectDiagramDialog({ name, objectId, choices, chosen, onCreate, onClose }: {
  name: string; objectId: string;
  choices: { id: string; name: string }[];
  chosen: string | null;
  onCreate: (diagramTypeId: string, excludeObjectTypeIds: string[]) => Promise<void>;
  onClose: () => void;
}) {
  const a = useAction();
  const [diagramTypeId, setDiagramTypeId] = useState(chosen ?? choices[0]?.id ?? '');
  const [excluded, setExcluded] = useState<Set<string>>(new Set());
  const preview = useSubjectPreview(objectId, diagramTypeId);
  const create = () => a.run(() => onCreate(diagramTypeId, [...excluded]));
  // With nothing to choose, asking would only add a click.
  const skipped = useRef(false);
  const nothingToAsk = choices.length <= 1 && preview.data?.neighbours.length === 0;
  useEffect(() => {
    if (nothingToAsk && !skipped.current) { skipped.current = true; void create(); }
  }, [nothingToAsk]); // eslint-disable-line react-hooks/exhaustive-deps
  if (nothingToAsk && !a.error) return null;
  return (
    <Modal title={tr('Diagram of {{name}}', { name })} onClose={onClose}>
      <p>{tr('{{name}} has no diagram yet. It opens with {{name}} drawn round what it contains, and what it relates to around it.', { name })}</p>
      <ErrorMessage error={a.error ?? preview.error} />
      {choices.length > 1 && (
        <Field label={tr('Diagram type')}>
          <select value={diagramTypeId} onChange={(e) => { setDiagramTypeId(e.target.value); setExcluded(new Set()); }}>
            {choices.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
          </select>
        </Field>
      )}
      {preview.isLoading && <p className="muted">{tr('Loading…')}</p>}
      {preview.data && <SubjectTypesPicker preview={preview.data} excluded={excluded} onChange={setExcluded} />}
      <div className="row">
        <button className="primary" disabled={a.busy || !diagramTypeId || !preview.data} onClick={() => void create()}>{tr('Create and open')}</button>
        <button onClick={onClose}>{tr('Cancel')}</button>
      </div>
    </Modal>
  );
}
