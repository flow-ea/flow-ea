import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { StrictMode, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter } from 'react-router-dom';
import { App } from './App';
import { keycloak } from './auth';
import { browserLanguage, LanguageBoundary, showLanguage, startingLanguage, tr } from './i18n';
import { SharedApp } from './SharedApp';
import { shareMode, shareTokenFromPath } from './shareMode';
import './styles.css';

const queryClient = new QueryClient({
  defaultOptions: { queries: { retry: false, refetchOnWindowFocus: false } },
});
const root = createRoot(document.getElementById('root')!);
const render = (app: ReactNode, basename?: string) => root.render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <BrowserRouter {...(basename ? { basename } : {})}><LanguageBoundary>{app}</LanguageBoundary></BrowserRouter>
    </QueryClientProvider>
  </StrictMode>,
);

// A share link needs no sign-in, so Keycloak is never started for one (11.1). It follows the viewer's browser,
// never the sharer's language (19.3).
const token = shareTokenFromPath(location.pathname);
if (token) {
  shareMode.token = token;
  await showLanguage(browserLanguage(), { remember: false });
  render(<SharedApp token={token} embed={new URLSearchParams(location.search).has('embed')} />, `/s/${token}`);
} else {
  await showLanguage(startingLanguage());
  keycloak.init({ onLoad: 'login-required', pkceMethod: 'S256', checkLoginIframe: false }).then(() => {
    render(<App />);
  }).catch(() => {
    root.render(<p role="alert">{tr('Sign-in is not available. Check that Keycloak is running, then reload this page.')}</p>);
  });
}
