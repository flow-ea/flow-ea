import { useQueryClient } from '@tanstack/react-query';
import { api } from '../api';
import { currentLanguage, languageName, offeredLanguages, showLanguage, tr } from '../i18n';

/** Chooses the interface's language, kept with the person so that it follows them to any device (19.1, 19.2). */
export function LanguageSelect() {
  const qc = useQueryClient();
  const offered = offeredLanguages();
  if (offered.length < 2) return null;
  const choose = async (language: string) => {
    await api.patch('/me', { language });
    qc.setQueryData(['me'], (me: { user: object } | undefined) => me && { ...me, user: { ...me.user, language } });
    await showLanguage(language);
  };
  return (
    <label className="switcher">
      <span className="sr-only">{tr('Language')}</span>
      <select value={currentLanguage()} onChange={(e) => void choose(e.target.value)}>
        {offered.map((l) => <option key={l} value={l} lang={l}>{languageName(l)}</option>)}
      </select>
    </label>
  );
}
