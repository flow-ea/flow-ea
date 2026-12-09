import { useQuery } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { api } from '../api';
import { keycloak } from '../auth';
import { tr } from '../i18n';
import { renderMarkdown } from '../lib/markdown';
import { useSession } from '../session';
import { Modal } from './Modal';

export interface Announcement { enabled: boolean; text: string; updatedAt: string | null }

const SEEN = 'flow-ea.announcement-seen';

/**
 * Which sign-in and which announcement were last dismissed. A sign-in is told apart by when the
 * person entered their password, which refreshing the token does not change, so the announcement
 * comes back on the next sign-in, or once an Administrator changes it (15.10).
 */
const seenKey = (orgId: string, updatedAt: string) => `${orgId}|${keycloak.tokenParsed?.auth_time ?? ''}|${updatedAt}`;

export const markAnnouncementSeen = (orgId: string, updatedAt: string) => localStorage.setItem(SEEN, seenKey(orgId, updatedAt));

export const useAnnouncement = () => {
  const { O } = useSession();
  return useQuery({ queryKey: ['announcement', O], queryFn: () => api.get<Announcement>(`${O}/announcement`) });
};

export function AnnouncementDialog({ text, onClose }: { text: string; onClose: () => void }) {
  return (
    <Modal title={tr('Announcement')} onClose={onClose}>
      <div className="announcement">{renderMarkdown(text)}</div>
      <div className="row">
        <button className="primary" autoFocus onClick={onClose}>{tr('OK')}</button>
      </div>
    </Modal>
  );
}

/**
 * Shows the organisation's announcement once each sign-in, if an Administrator has turned it on (15.10).
 * Whether to show it is decided once, when it first loads, so refreshing data after some other change
 * never brings it back while the page is open.
 */
export function AnnouncementOnSignIn() {
  const { org } = useSession();
  const { data } = useAnnouncement();
  const [shown, setShown] = useState<Announcement | null | undefined>(undefined);
  useEffect(() => {
    if (shown !== undefined || !data) return;
    const due = data.enabled && data.text.trim() !== '' && !!data.updatedAt && localStorage.getItem(SEEN) !== seenKey(org.id, data.updatedAt);
    setShown(due ? data : null);
  }, [data, shown, org.id]);
  if (!shown) return null;
  const close = () => {
    markAnnouncementSeen(org.id, shown.updatedAt!);
    setShown(null);
  };
  return <AnnouncementDialog text={shown.text} onClose={close} />;
}
