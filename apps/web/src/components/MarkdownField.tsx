import { useRef, useState, type KeyboardEvent } from 'react';
import { renderMarkdown } from '../lib/markdown';
import { tr } from '../i18n';

/**
 * Long text with Markdown (16.5). Cmd/Ctrl+Shift+M switches between editing and the styled view,
 * and Cmd/Ctrl+S saves the form it is in.
 */
export function MarkdownField({ value, onChange, label, rows = 3 }: { value: string; onChange: (v: string) => void; label: string; rows?: number }) {
  const [preview, setPreview] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const onKey = (e: KeyboardEvent) => {
    const mod = e.metaKey || e.ctrlKey;
    if (mod && e.shiftKey && e.key.toLowerCase() === 'm') { e.preventDefault(); setPreview((p) => !p); }
    if (mod && !e.shiftKey && e.key.toLowerCase() === 's') { e.preventDefault(); box.current?.closest('form')?.requestSubmit(); }
  };
  return (
    <div className="markdown-field" ref={box} onKeyDown={onKey}>
      {preview
        ? <div className="markdown" tabIndex={0} aria-label={`${label}, styled`}>{value ? renderMarkdown(value) : <span className="muted">{tr('Nothing written yet.')}</span>}</div>
        : <textarea rows={rows} value={value} onChange={(e) => onChange(e.target.value)} />}
      <button type="button" className="link hint" aria-pressed={preview} title={tr('Cmd or Ctrl+Shift+M')} onClick={() => setPreview(!preview)}>
        {preview ? tr('Edit') : tr('Preview Markdown')}
      </button>
    </div>
  );
}
