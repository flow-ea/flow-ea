import { useQuery } from '@tanstack/react-query';
import { api } from '../api';
import { useSession } from '../session';
import { Modal } from './Modal';
import { ErrorMessage, useAction } from './ui';
import { tr } from '../i18n';

interface Impact {
  object: { id: string; name: string };
  relationships: { id: string; label: string }[];
  diagrams: { id: string; name: string; placed: boolean; subject: boolean }[];
  references: { id: string; kind: string; attribute: string; name: string | null }[];
  children: { id: string; name: string }[];
}

/** Shows everything a deletion touches, and only then lets the user confirm (2.13). */
export function DeleteObjectDialog({ objectId, onClose, onDeleted }: { objectId: string; onClose: () => void; onDeleted: () => void }) {
  const { W } = useSession();
  const impact = useQuery({ queryKey: ['impact', W, objectId], queryFn: () => api.get<Impact>(`${W}/objects/${objectId}/impact`), gcTime: 0 });
  const a = useAction();
  const i = impact.data;
  return (
    <Modal title={i ? tr('Delete {{name}} from the model?', { name: i.object.name }) : tr('Delete from the model?')} onClose={onClose}>
      <ErrorMessage error={impact.error ?? a.error} />
      {i && (
        <>
          <p>{tr('This removes it for everyone. An Administrator can restore it from the archive in Settings.')}</p>
          <h3>{tr('{{count, number}} relationships will be archived with it', { count: i.relationships.length })}</h3>
          {i.relationships.length > 0 && <ul>{i.relationships.map((r) => <li key={r.id}>{r.label}</li>)}</ul>}
          <h3>{tr('{{count, number}} diagrams will change', { count: i.diagrams.length })}</h3>
          {i.diagrams.length > 0 && (
            <ul>
              {i.diagrams.map((d) => (
                <li key={d.id}>{d.subject && d.placed ? tr('{{name}}: loses its subject and this object', { name: d.name }) : d.subject ? tr('{{name}}: loses its subject', { name: d.name }) : tr('{{name}}: loses this object', { name: d.name })}</li>
              ))}
            </ul>
          )}
          {i.references.length > 0 && (
            <>
              <h3>{tr('{{count, number}} references will be cleared', { count: i.references.length })}</h3>
              <ul>{i.references.map((r) => <li key={`${r.id}-${r.attribute}`}>{tr('{{attribute}} on {{name}}', { attribute: r.attribute, name: r.name ?? tr('a relationship') })}</li>)}</ul>
            </>
          )}
          {i.children.length > 0 && (
            <>
              <h3>{tr('{{count, number}} objects inside it will move to the top level', { count: i.children.length })}</h3>
              <ul>{i.children.map((c) => <li key={c.id}>{c.name}</li>)}</ul>
            </>
          )}
          <p className="muted">{tr('The diagrams themselves stay. Scenarios will be listed here once they exist.')}</p>
        </>
      )}
      <div className="row">
        <button
          className="danger" disabled={!i || a.busy}
          onClick={async () => { if (await a.run(() => api.del(`${W}/objects/${objectId}`))) onDeleted(); }}
        >
          {tr('Delete from model')}
        </button>
        <button onClick={onClose}>{tr('Cancel')}</button>
      </div>
    </Modal>
  );
}
