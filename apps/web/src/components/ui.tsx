import { Check, ChevronDown, ChevronRight, Copy } from 'lucide-react';
import type { FieldError } from '@flow-ea/shared';
import { useQueryClient } from '@tanstack/react-query';
import { useState, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { ApiError } from '../api';
import { tr } from '../i18n';

export function ErrorMessage({ error }: { error: unknown }) {
  if (!error) return null;
  // A refusal that names a diagram, such as the one already about an object (3.33), offers to open it.
  const diagramId = error instanceof ApiError ? error.diagramId : undefined;
  return (
    <p className="error" role="alert">
      {error instanceof Error ? error.message : String(error)}
      {diagramId && <> <Link to={`/diagrams/${diagramId}`}>{tr('Open that diagram')}</Link></>}
    </p>
  );
}

/** Copies text to the clipboard, saying so for a moment. With no label, it is an icon named by its title. */
export function CopyButton({ text, label, title }: { text: string; label?: string; title?: string }) {
  const [copied, setCopied] = useState(false);
  const copy = () => void navigator.clipboard.writeText(text).then(() => { setCopied(true); setTimeout(() => setCopied(false), 1500); });
  if (label) return <button type="button" onClick={copy}>{copied ? tr('Copied') : label}</button>;
  const name = copied ? tr('Copied') : title ?? tr('Copy');
  return (
    <button type="button" className="icon-button" title={name} aria-label={name} onClick={copy}>
      {copied ? <Check size={14} aria-hidden /> : <Copy size={14} aria-hidden />}
    </button>
  );
}

/** Shortens text to about max characters by cutting out its middle, so the start and end of an address both show. */
export function middleCut(text: string, max = 48): string {
  if (text.length <= max) return text;
  const tail = Math.floor((max - 1) / 3);
  return `${text.slice(0, max - 1 - tail)}…${text.slice(text.length - tail)}`;
}

/** A long address, shortened in the middle, with the whole of it on hover and a button to copy it. */
export function ShortAddress({ url, max = 48 }: { url: string; max?: number }) {
  return (
    <span className="short-address">
      <code title={url}>{middleCut(url, max)}</code>
      <CopyButton text={url} title={tr('Copy the address')} />
    </span>
  );
}

export function Field({ label, error, hint, children }: { label: string; error?: string | undefined; hint?: string; children: ReactNode }) {
  return (
    <label className="field">
      <span className="field-label">{label}</span>
      {children}
      {hint && <span className="hint">{hint}</span>}
      {error && <span className="field-error" role="alert">{error}</span>}
    </label>
  );
}

/** Runs a change, shows its error and refreshes the data on screen. */
export function useAction() {
  const qc = useQueryClient();
  const [error, setError] = useState<unknown>(null);
  const [fields, setFields] = useState<FieldError[]>([]);
  const [busy, setBusy] = useState(false);
  const run = async (fn: () => Promise<unknown>): Promise<boolean> => {
    setBusy(true);
    setError(null);
    setFields([]);
    try {
      await fn();
      await qc.invalidateQueries();
      return true;
    } catch (e) {
      setError(e);
      if (e instanceof ApiError) setFields(e.fields);
      return false;
    } finally {
      setBusy(false);
    }
  };
  const clear = () => { setError(null); setFields([]); };
  const fail = (message: string, f: FieldError[] = []) => { setError(new Error(message)); setFields(f); };
  return { run, error, fields, busy, clear, fail };
}

export function Panel({ title, actions, children }: { title: string; actions?: ReactNode; children: ReactNode }) {
  return (
    <section className="panel">
      <header className="panel-header"><h2>{title}</h2><div className="row">{actions}</div></header>
      {children}
    </section>
  );
}

export const Disclosure = ({ open }: { open: boolean }) => (open ? <ChevronDown size={14} aria-hidden /> : <ChevronRight size={14} aria-hidden />);
export const Swatch = ({ colour }: { colour: string }) => <span className="swatch" style={{ background: colour }} aria-hidden />;
