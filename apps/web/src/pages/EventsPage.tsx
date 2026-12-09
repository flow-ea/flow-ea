import { useQuery } from '@tanstack/react-query';
import { api } from '../api';
import { ErrorMessage, Panel } from '../components/ui';
import { useSession } from '../session';
import { formatDateTime, tr } from '../i18n';

interface EventRow {
  id: string; type: string; time: string; route: string; correlationId: string; publishedAt: string | null;
  item: { id: string; state: { name?: string } };
}

export function EventsPage() {
  const { O } = useSession();
  const { data, error } = useQuery({ queryKey: ['events', O], queryFn: () => api.get<EventRow[]>(`${O}/events?limit=200`) });
  return (
    <Panel title={tr('Events')}>
      <ErrorMessage error={error} />
      <table>
        <thead><tr><th>{tr('When')}</th><th>{tr('Event')}</th><th>{tr('Item')}</th><th>{tr('Route')}</th><th>{tr('Published')}</th></tr></thead>
        <tbody>
          {data?.map((e) => (
            <tr key={e.id}>
              <td>{formatDateTime(e.time)}</td>
              <td><code>{e.type}</code></td>
              <td>{e.item.state?.name ?? e.item.id}</td>
              <td>{e.route}</td>
              <td>{e.publishedAt ? tr('Yes') : tr('Not yet')}</td>
            </tr>
          ))}
          {data?.length === 0 && <tr><td colSpan={5} className="muted">{tr('No events yet.')}</td></tr>}
        </tbody>
      </table>
    </Panel>
  );
}
