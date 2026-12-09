import { isAdministrator } from '@flow-ea/shared';
import type { Metamodel } from '@flow-ea/shared';
import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../api';
import { useDomains } from '../components/ObjectFields';
import { ErrorMessage, Panel, Swatch } from '../components/ui';
import { useSession } from '../session';
import { FILES } from './metamodelNavigation';
import { formatDate, formatNumber, tr } from '../i18n';
import { Trans } from 'react-i18next';

interface DiagramRow { id: string; name: string; typeName: string; views: number; edits: number; updatedAt: string }
interface ObjectRow { id: string; name: string; objectTypeId: string; edits: number; updatedAt: string }
interface Overview {
  counts: { objects: number; relationships: number; diagrams: number };
  byType: { objectTypeId: string; count: number }[];
  pinned: DiagramRow[]; recent: DiagramRow[]; mostViewed: DiagramRow[]; mostEdited: DiagramRow[];
  recentObjects: ObjectRow[]; mostEditedObjects: ObjectRow[];
  health: { unconnected: number };
}

function DiagramList({ title, rows, detail, empty }: { title: string; rows: DiagramRow[]; detail: (d: DiagramRow) => string; empty: string }) {
  return (
    <Panel title={title}>
      <ul className="plain">
        {rows.map((d) => <li key={d.id}><Link to={`/diagrams/${d.id}`}>{d.name}</Link> <span className="muted">{detail(d)}</span></li>)}
        {rows.length === 0 && <li className="muted">{empty}</li>}
      </ul>
    </Panel>
  );
}

/** The next steps for a new workspace, so that a first model takes minutes and no training (N10). */
function GettingStarted({ m, o, canAdmin, canWrite, canDraw }: { m: Metamodel; o: Overview; canAdmin: boolean; canWrite: boolean; canDraw: boolean }) {
  const done = { metamodel: m.objectTypes.length > 0, object: o.counts.objects > 0, relationship: o.counts.relationships > 0, diagram: o.counts.diagrams > 0 };
  if (Object.values(done).every(Boolean)) return null;
  const step = (isDone: boolean, children: React.ReactNode) => <li><span className="check-mark" aria-hidden>{isDone ? '✓' : '○'}</span><span className="sr-only">{isDone ? tr('Done: ') : tr('To do: ')}</span>{children}</li>;
  return (
    <Panel title={tr('Getting started')}>
      <ol className="checklist">
        {step(done.metamodel, canAdmin ? <Trans i18nKey="<a>Import a metamodel</a> to define what your model can hold." components={{ a: <Link to={`/settings/metamodel#${FILES}`} /> }} /> : tr('An Administrator defines what your model can hold.'))}
        {step(done.object, canWrite ? <Trans i18nKey="<add>Add your first object</add>, or <import>import a spreadsheet</import>." components={{ add: <Link to="/objects" />, import: <Link to="/settings/import" /> }} /> : tr('Objects appear here once someone adds them.'))}
        {step(done.relationship, tr('Open an object and connect it to another.'))}
        {step(done.diagram, canDraw ? <Trans i18nKey="<a>Draw a diagram</a> of anything in the model." components={{ a: <Link to="/diagrams" /> }} /> : tr('Diagrams appear here once someone draws them.'))}
      </ol>
    </Panel>
  );
}

/** The front page of a workspace (8.7). Health grows with conformance rules in phase 5b. */
export function OverviewPage() {
  const { W, M, workspace, org, canWrite, canDraw } = useSession();
  const [domainId, setDomainId] = useState('');
  const domains = useDomains();
  const mm = useQuery({ queryKey: ['metamodel', M], queryFn: () => api.get<Metamodel>(M) });
  const o = useQuery({
    queryKey: ['overview', W, domainId],
    queryFn: () => api.get<Overview>(`${W}/overview${domainId ? `?domainId=${domainId}` : ''}`),
    enabled: !!W,
  });
  if (!workspace) return <p>{tr('There are no workspaces yet.')} {isAdministrator(org.roles) ? <Trans i18nKey="Create one in <a>Settings</a>." components={{ a: <Link to="/settings" /> }} /> : tr('An Administrator can create one.')}</p>;
  const typeOf = (id: string) => mm.data?.objectTypes.find((t) => t.id === id);
  const data = o.data;
  return (
    <>
      <ErrorMessage error={o.error} />
      {data && mm.data && <GettingStarted m={mm.data} o={data} canAdmin={isAdministrator(org.roles)} canWrite={canWrite} canDraw={canDraw} />}
      <Panel title={workspace.name} actions={!!domains.data?.length && (
        <label><span className="sr-only">{tr('Filter by domain')}</span>
          <select value={domainId} onChange={(e) => setDomainId(e.target.value)}>
            <option value="">{tr('All domains')}</option>
            {domains.data.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
          </select>
        </label>
      )}>
        {data && (
          <>
            <div className="stats">
              <div className="stat"><Trans i18nKey="<strong>{{count, number}}</strong> objects" count={data.counts.objects} components={{ strong: <strong /> }} /></div>
              <div className="stat"><Trans i18nKey="<strong>{{count, number}}</strong> relationships" count={data.counts.relationships} components={{ strong: <strong /> }} /></div>
              <div className="stat"><Trans i18nKey="<strong>{{count, number}}</strong> diagrams" count={data.counts.diagrams} components={{ strong: <strong /> }} /></div>
            </div>
            <ul className="inline">
              {data.byType.map((t) => {
                const type = typeOf(t.objectTypeId);
                return type ? <li key={t.objectTypeId}><Swatch colour={type.colour} /> <Link to={`/objects?type=${type.id}`}>{type.pluralName}</Link> {formatNumber(t.count)}</li> : null;
              })}
            </ul>
            {data.health.unconnected > 0 && <p role="status">{tr('{{count, number}} objects are connected to nothing.', { count: data.health.unconnected })}</p>}
          </>
        )}
      </Panel>
      {data && (
        <div className="grid-2">
          <DiagramList title={tr('Pinned diagrams')} rows={data.pinned} detail={(d) => d.typeName} empty={tr('Pin a diagram in Diagrams to keep it here.')} />
          <DiagramList title={tr('Recent diagrams')} rows={data.recent} detail={(d) => formatDate(d.updatedAt)} empty={tr('No diagrams yet.')} />
          <DiagramList title={tr('Most viewed')} rows={data.mostViewed} detail={(d) => tr('{{count, number}} views', { count: d.views })} empty={tr('Nothing viewed yet.')} />
          <DiagramList title={tr('Most edited')} rows={data.mostEdited} detail={(d) => tr('{{count, number}} edits', { count: d.edits })} empty={tr('Nothing edited yet.')} />
          <Panel title={tr('Recently changed objects')}>
            <ul className="plain">
              {data.recentObjects.map((x) => <li key={x.id}><Link to={`/objects/${x.id}`}>{x.name}</Link> <span className="muted">{typeOf(x.objectTypeId)?.name}</span></li>)}
              {data.recentObjects.length === 0 && <li className="muted">{tr('No objects yet.')}</li>}
            </ul>
          </Panel>
          <Panel title={tr('Most edited objects')}>
            <ul className="plain">
              {data.mostEditedObjects.map((x) => <li key={x.id}><Link to={`/objects/${x.id}`}>{x.name}</Link> <span className="muted">{tr('{{count, number}} edits', { count: x.edits })}</span></li>)}
              {data.mostEditedObjects.length === 0 && <li className="muted">{tr('Nothing edited yet.')}</li>}
            </ul>
          </Panel>
        </div>
      )}
    </>
  );
}
