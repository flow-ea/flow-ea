import { CircleHelp } from 'lucide-react';
import { useLocation } from 'react-router-dom';
import { helpTopicFor, helpUrl } from '../help';
import { tr } from '../i18n';

/** Opens the documentation (16.6) at the page about what is on screen, in a new tab so that nothing open here is lost. */
export function HelpLink({ withText = false }: { withText?: boolean }) {
  const { pathname } = useLocation();
  return (
    <a className="help-link" href={helpUrl(helpTopicFor(pathname))} target="_blank" rel="noopener" title={tr('Help for this page')} aria-label={withText ? undefined : tr('Help')}>
      <CircleHelp size={16} aria-hidden />{withText && <> {tr('Help')}</>}
    </a>
  );
}
