import { hasAccess, isAdministrator, ACCESS } from '@flow-ea/shared';
import { Navigate, NavLink, Route, Routes, useLocation } from 'react-router-dom';
import { ConnectionsPage } from '../components/Connections';
import { ArchivePage } from './ArchivePage';
import { useSession } from '../session';
import { EventsPage } from './EventsPage';
import { ImportPage } from './ImportPage';
import { MembersPanel } from './MembersPanel';
import { MetamodelPage } from './MetamodelPage';
import { ReviewSettingsPage } from './ReviewSettingsPage';
import { SettingsPage } from './SettingsPage';
import { tr } from '../i18n';

/**
 * Settings holds what configures the organisation rather than what is modelled in it: general settings,
 * its members (15.11 to 15.17), the archive (2.15 to 2.19), the metamodel, imports, reviews against sources (14.5 to 14.13, 15.9), the event log (15.8) and each person's connections to sources (14.26), each on a tab of its own so the main navigation stays short.
 */
export function SettingsSection() {
  const { org } = useSession();
  const canRead = hasAccess(org.roles, ACCESS.modelRead);
  const isAdmin = isAdministrator(org.roles);
  const canRun = hasAccess(org.roles, ACCESS.aiRun);
  return (
    <>
      <nav className="subnav" aria-label={tr('Settings')}>
        <NavLink to="/settings" end>{tr('General')}</NavLink>
        {canRead && <NavLink to="/settings/members">{tr('Members')}</NavLink>}
        {canRead && <NavLink to="/settings/metamodel">{tr('Metamodel')}</NavLink>}
        {isAdmin && <NavLink to="/settings/import">{tr('Import')}</NavLink>}
        {isAdmin && <NavLink to="/settings/reviews">{tr('AI Reviews')}</NavLink>}
        {isAdmin && <NavLink to="/settings/archive">{tr('Archive')}</NavLink>}
        {isAdmin && <NavLink to="/settings/events">{tr('Events')}</NavLink>}
        {canRun && <NavLink to="/settings/connections">{tr('Connections')}</NavLink>}
      </nav>
      <Routes>
        <Route index element={<SettingsPage />} />
        <Route path="members" element={canRead ? <MembersPanel isAdmin={isAdmin} /> : <p>{tr('That page does not exist.')}</p>} />
        <Route path="metamodel" element={<MetamodelPage />} />
        <Route path="import" element={<ImportPage />} />
        <Route path="reviews" element={<ReviewSettingsPage />} />
        <Route path="archive" element={isAdmin ? <ArchivePage /> : <p>{tr('That page does not exist.')}</p>} />
        <Route path="events" element={<EventsPage />} />
        <Route path="connections" element={<ConnectionsPage />} />
        <Route path="*" element={<p>{tr('That page does not exist.')}</p>} />
      </Routes>
    </>
  );
}

/** Sends an old address (/metamodel, /import, /events) to its place under Settings, keeping a chosen type in the hash. */
export function MovedToSettings({ to }: { to: string }) {
  const { hash, search } = useLocation();
  return <Navigate to={`${to}${search}${hash}`} replace />;
}
