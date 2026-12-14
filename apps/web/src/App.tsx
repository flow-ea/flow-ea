import { hasAccess, ACCESS } from '@flow-ea/shared';
import { useQuery } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { Link, Navigate, NavLink, Route, Routes, useMatch } from 'react-router-dom';
import { api } from './api';
import { keycloak } from './auth';
import { ErrorMessage, Field, useAction } from './components/ui';
import { SearchPalette } from './components/SearchPalette';
import { CanvasPage } from './canvas/CanvasPage';
import { DiagramsPage } from './pages/DiagramsPage';
import { ExplorerPage } from './pages/ExplorerPage';
import { FindingsPage } from './pages/FindingsPage';
import { GovernanceSection } from './pages/GovernancePage';
import { InitiativePage, InitiativesPage } from './pages/InitiativesPage';
import { ObjectPage } from './pages/ObjectPage';
import { ObjectsPage } from './pages/ObjectsPage';
import { OverviewPage } from './pages/OverviewPage';
import { RelationshipsPage } from './pages/RelationshipsPage';
import { ConnectCallback } from './components/Connections';
import { AnnouncementOnSignIn } from './components/Announcement';
import { MovedToSettings, SettingsSection } from './pages/SettingsSection';
import { SessionProvider, type Org, type Workspace } from './session';
import { ThemeSelect, useTheme } from './theme';
import { LanguageSelect } from './components/LanguageSelect';
import { HelpLink } from './components/HelpLink';
import { languageFor, showLanguage, tr } from './i18n';
import { Trans } from 'react-i18next';
import { rolesLabel } from './labels';

interface Me {
  user: { id: string; email: string; name: string; language: string | null }; organisations: Org[]; canCreateOrganisation: boolean;
  companySignIn: { name: string } | null;
}

/** Only the first organisation can be created (15.18). Anyone else signed in waits to be added. */
function NotAMember() {
  return (
    <main className="centred">
      <h1>{tr('You are not a member yet')}</h1>
      <p>{tr('Ask one of your organisation\'s Administrators to add you, then sign in again.')}</p>
      <button onClick={() => keycloak.logout()}>{tr('Sign out')}</button>
    </main>
  );
}

/** A password sign-in whose email is in one of the organisation's company domains, which must use the company's (15.16). */
function CompanySignInRequired({ company }: { company: string }) {
  return (
    <main className="centred">
      <h1>{tr('Sign in with {{company}}', { company })}</h1>
      <p>{tr('People with your email address sign in to this organisation through {{company}}. Sign out, then choose {{company}} on the sign-in page.', { company })}</p>
      <button className="primary" onClick={() => keycloak.logout()}>{tr('Sign out')}</button>
    </main>
  );
}

function CreateOrg() {
  const [name, setName] = useState('');
  const a = useAction();
  return (
    <main className="centred">
      <h1>{tr('Create your organisation')}</h1>
      <p>{tr('You are not in an organisation yet. Create one, or ask an Administrator to add you.')}</p>
      <form onSubmit={(e) => { e.preventDefault(); void a.run(() => api.post('/orgs', { name })); }}>
        <Field label={tr('Organisation name')}><input value={name} onChange={(e) => setName(e.target.value)} required /></Field>
        <ErrorMessage error={a.error} />
        <button className="primary" disabled={a.busy}>{tr('Create organisation')}</button>
      </form>
    </main>
  );
}

const remembered = (key: string) => localStorage.getItem(`flow-ea.${key}`);
const remember = (key: string, v: string) => localStorage.setItem(`flow-ea.${key}`, v);

export function App() {
  useTheme();
  const onCanvas = useMatch('/diagrams/:id');
  const me = useQuery({ queryKey: ['me'], queryFn: () => api.get<Me>('/me') });
  const [wsId, setWsId] = useState<string | null>(remembered('workspace'));

  // An instance holds one organisation, so there is nothing to choose (15.8). The remembered one is
  // kept only so that tests, which create several in one instance, can pin theirs.
  const orgs = me.data?.organisations ?? [];
  const org = orgs.find((o) => o.id === remembered('org')) ?? orgs[0] ?? null;
  const canRead = !!org && !org.companySignInRequired && hasAccess(org.roles, ACCESS.modelRead);
  // Findings are each person's own, from reviews they start, so viewers have none (14.16).
  const canReview = !!org && hasAccess(org.roles, ACCESS.findingsRead);
  // Governance is a role of its own, which an Administrator does not have by being one (14.27).
  const canGovern = canRead && hasAccess(org.roles, ACCESS.governance);
  const workspaces = useQuery({
    queryKey: ['workspaces', org?.id],
    queryFn: () => api.get<Workspace[]>(`/orgs/${org!.id}/workspaces`),
    enabled: canRead,
  });
  const workspace = workspaces.data?.find((w) => w.id === wsId) ?? workspaces.data?.[0] ?? null;

  // The person's own choice, wherever they chose it, replaces what this browser started in (19.2).
  const language = me.data ? languageFor(me.data.user.language) : null;
  useEffect(() => { if (language) void showLanguage(language); }, [language]);
  useEffect(() => { if (org) remember('org', org.id); }, [org]);
  useEffect(() => { if (workspace) remember('workspace', workspace.id); }, [workspace]);

  if (me.isPending) return <p className="centred">{tr('Loading')}</p>;
  if (me.isError) return <main className="centred"><ErrorMessage error={me.error} /></main>;
  if (!org) return me.data.canCreateOrganisation ? <CreateOrg /> : <NotAMember />;
  if (org.companySignInRequired) return <CompanySignInRequired company={me.data.companySignIn?.name ?? tr('your company')} />;

  const O = `/orgs/${org.id}`;
  const editingWorkspace = workspaces.data?.find((w) => w.editing) ?? null;
  const session = {
    org, userId: me.data.user.id, companySignIn: me.data.companySignIn, workspace, workspaces: workspaces.data ?? [], O, M: `${O}/metamodel`,
    W: workspace ? `${O}/workspaces/${workspace.id}` : '',
    // Live changes only by promotion, so nobody edits it directly (8.9).
    canWrite: hasAccess(org.roles, ACCESS.modelWrite) && !workspace?.live && !org.modelReadOnly,
    // A read-only model still lets people draw what it holds (15.19).
    canDraw: hasAccess(org.roles, ACCESS.modelWrite) && !workspace?.live,
    editingWorkspace,
    switchWorkspace: setWsId,
  };

  // The canvas fills the whole window, with its own floating controls (17.1).
  if (onCanvas && canRead) {
    return (
      <SessionProvider value={session}>
        <CanvasPage id={onCanvas.params.id!} />
        {workspace && <SearchPalette />}
        <AnnouncementOnSignIn />
      </SessionProvider>
    );
  }

  return (
    <SessionProvider value={session}>
      <header className="topbar">
        <Link to="/" className="site-name">{org.name}</Link>
        {canRead && (
          <label className="switcher">
            <span className="sr-only">{tr('Workspace')}</span>
            <select value={workspace?.id ?? ''} onChange={(e) => setWsId(e.target.value)} disabled={!workspaces.data?.length}>
              {!workspaces.data?.length && <option value="">{tr('No workspaces')}</option>}
              {workspaces.data?.map((w) => <option key={w.id} value={w.id}>{w.live ? tr('{{name}} (Live)', { name: w.name }) : w.editing ? tr('{{name}} (editing Live)', { name: w.name }) : w.name}</option>)}
            </select>
          </label>
        )}
        <nav aria-label={tr('Main')}>
          {canRead && <NavLink to="/overview">{tr('Overview')}</NavLink>}
          {canRead && <NavLink to="/diagrams">{tr('Diagrams')}</NavLink>}
          {canRead && <NavLink to="/objects">{tr('Catalogue')}</NavLink>}
          {canRead && <NavLink to="/relationships">{tr('Relationships')}</NavLink>}
          {canRead && <NavLink to="/explore">{tr('Explore')}</NavLink>}
          {canReview && <NavLink to="/findings">{tr('Findings')}</NavLink>}
          {canGovern && <NavLink to="/governance">{tr('Governance')}</NavLink>}
          {canRead && workspace?.editing && <NavLink to="/initiatives">{tr('Initiatives')}</NavLink>}
          <NavLink to="/settings">{tr('Settings')}</NavLink>
        </nav>
        <span className="spacer" />
        {canRead && <span className="muted hint" title={tr('Search everything')}>{tr('Ctrl+K to search')}</span>}
        <HelpLink withText />
        <LanguageSelect />
        <ThemeSelect />
        <span className="who">{me.data.user.name} · {rolesLabel(org.roles)}</span>
        <button onClick={() => keycloak.logout()}>{tr('Sign out')}</button>
      </header>
      <main className="page">
        {workspace?.live && (
          <p className="notice live-notice" role="status">
            <Trans i18nKey="<strong>Live.</strong> This workspace changes only when an initiative is promoted, so it is read-only here." components={{ strong: <strong /> }} />
            {editingWorkspace && <> <Trans i18nKey="Make changes in <workspace>{{name}}</workspace>." values={{ name: editingWorkspace.name }} components={{ workspace: <button className="link" onClick={() => setWsId(editingWorkspace.id)} /> }} /></>}
          </p>
        )}
        {org.modelReadOnly && !workspace?.live && canRead && (
          <p className="notice live-notice" role="status">
            <Trans i18nKey="<strong>Read-only model.</strong> Objects and relationships come from another system and cannot be changed here, but diagrams can still be drawn from them." components={{ strong: <strong /> }} />
          </p>
        )}
        <Routes>
          <Route path="/" element={<Navigate to={canRead ? '/overview' : '/settings'} replace />} />
          <Route path="/overview" element={<OverviewPage />} />
          <Route path="/diagrams" element={<DiagramsPage />} />
          <Route path="/relationships" element={<RelationshipsPage />} />
          <Route path="/explore" element={<ExplorerPage />} />
          <Route path="/findings" element={<FindingsPage />} />
          <Route path="/governance/*" element={<GovernanceSection />} />
          <Route path="/initiatives" element={<InitiativesPage />} />
          <Route path="/initiatives/:id" element={<InitiativePage />} />
          <Route path="/import" element={<MovedToSettings to="/settings/import" />} />
          <Route path="/objects" element={<ObjectsPage />} />
          <Route path="/objects/:id" element={<ObjectPage />} />
          <Route path="/metamodel" element={<MovedToSettings to="/settings/metamodel" />} />
          <Route path="/events" element={<MovedToSettings to="/settings/events" />} />
          <Route path="/settings/*" element={<SettingsSection />} />
          <Route path="/connections/callback" element={<ConnectCallback />} />
          <Route path="*" element={<p>{tr('That page does not exist.')}</p>} />
        </Routes>
      </main>
      {workspace && canRead && <SearchPalette />}
      <AnnouncementOnSignIn />
    </SessionProvider>
  );
}
