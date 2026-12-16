import { endFits, familyAtEnd, familyOf, type TypeNode } from './hierarchy.js';

/** The two types a matrix diagram joins (3.14). Each axis lists the objects of its type and its subtypes. */
export interface MatrixAxes { rowTypeId: string; columnTypeId: string }

interface Ends { id: string; sourceTypeId: string; targetTypeId: string }

/** A relationship type a matrix can show, and which axis holds its source. */
export interface MatrixOption<R extends Ends = Ends> { type: R; from: 'row' | 'column' }

/**
 * Whether a relationship from an object of one type to an object of another reads from row to column.
 * Where the axes overlap, a relationship could sit at two cells, so it always sits with its source as
 * the row if it can. This depends on the types alone, so paging and filtering never move it.
 */
const readsFromRow = (rowFamily: ReadonlySet<string>, columnFamily: ReadonlySet<string>, sourceTypeId: string, targetTypeId: string) =>
  rowFamily.has(sourceTypeId) && columnFamily.has(targetTypeId);

/**
 * The relationship types that can join some object on one axis to some object on the other, including
 * those defined on a subtype or an ancestor of an axis's type. Pass the derived types (2.18) with the rest.
 */
export function matrixOptions<R extends Ends>(types: readonly TypeNode[], relationshipTypes: readonly R[], axes: MatrixAxes): MatrixOption<R>[] {
  const rows = new Set(familyOf(types, axes.rowTypeId));
  const columns = new Set(familyOf(types, axes.columnTypeId));
  return relationshipTypes.flatMap((type) => {
    const sources = familyAtEnd(types, type.sourceTypeId, type.id);
    const targets = familyAtEnd(types, type.targetTypeId, type.id);
    const out: MatrixOption<R>[] = [];
    if (sources.some((t) => rows.has(t)) && targets.some((t) => columns.has(t))) out.push({ type, from: 'row' });
    const columnSources = sources.filter((t) => columns.has(t));
    const rowTargets = targets.filter((t) => rows.has(t));
    if (columnSources.some((s) => rowTargets.some((t) => !readsFromRow(rows, columns, s, t)))) out.push({ type, from: 'column' });
    return out;
  });
}

/** Whether an option can join a row of this type to a column of this type: one defined on a subtype fits only some cells. */
export function matrixOptionFits(types: readonly TypeNode[], axes: MatrixAxes, option: MatrixOption, rowTypeId: string, columnTypeId: string): boolean {
  const { type, from } = option;
  const [source, target] = from === 'row' ? [rowTypeId, columnTypeId] : [columnTypeId, rowTypeId];
  if (!endFits(types, source, type.sourceTypeId, type.id) || !endFits(types, target, type.targetTypeId, type.id)) return false;
  return from === 'row' || !readsFromRow(new Set(familyOf(types, axes.rowTypeId)), new Set(familyOf(types, axes.columnTypeId)), source, target);
}

/**
 * The options a matrix shows: those of the relationship types chosen for it, or all of them when none
 * are chosen. A chosen type that has since been deleted, or no longer joins the axes, is passed over.
 */
export function shownMatrixOptions<R extends Ends>(options: readonly MatrixOption<R>[], chosen: readonly string[]): MatrixOption<R>[] {
  const shown = options.filter((o) => chosen.includes(o.type.id));
  return shown.length ? shown : [...options];
}

/** The cell a relationship sits in, given its ends' types, or null when either end is not among the rows and columns on show. */
export function matrixCellOf(
  types: readonly TypeNode[], axes: MatrixAxes,
  rowTypes: ReadonlyMap<string, string>, columnTypes: ReadonlyMap<string, string>,
): (sourceId: string, targetId: string) => { rowId: string; columnId: string; from: 'row' | 'column' } | null {
  const rows = new Set(familyOf(types, axes.rowTypeId));
  const columns = new Set(familyOf(types, axes.columnTypeId));
  return (sourceId, targetId) => {
    if (rowTypes.has(sourceId) && columnTypes.has(targetId)) return { rowId: sourceId, columnId: targetId, from: 'row' };
    const s = columnTypes.get(sourceId);
    const t = rowTypes.get(targetId);
    return s && t && !readsFromRow(rows, columns, s, t) ? { rowId: targetId, columnId: sourceId, from: 'column' } : null;
  };
}
