import { Download } from 'lucide-react';
import { useState } from 'react';
import { api } from '../api';
import { Modal } from '../components/Modal';
import { ErrorMessage, Field, useAction } from '../components/ui';
import { useSession } from '../session';
import { useTheme, type Theme } from '../theme';
import { tr } from '../i18n';

/** Picks a picture (12.7) or the data behind the diagram (12.4). */
export function ExportMenu({ diagramId, name, onImage }: { diagramId: string; name: string; onImage: (format: 'png' | 'svg', theme: Theme) => Promise<void> }) {
  const { W } = useSession();
  const { theme } = useTheme();
  const [open, setOpen] = useState(false);
  const [format, setFormat] = useState<'png' | 'svg'>('png');
  const [imageTheme, setImageTheme] = useState<Theme>(theme);
  const a = useAction();
  return (
    <>
      <button title={tr('Export this diagram')} onClick={() => setOpen(true)}><Download size={16} aria-hidden /> {tr('Export')}</button>
      {open && (
        <Modal title={tr('Export this diagram')} onClose={() => setOpen(false)}>
          <form noValidate onSubmit={(e) => { e.preventDefault(); void a.run(async () => { await onImage(format, imageTheme); setOpen(false); }); }}>
            <h3>{tr('As a picture')}</h3>
            <div className="row">
              <Field label={tr('Format')}>
                <select value={format} onChange={(e) => setFormat(e.target.value as 'png' | 'svg')}><option value="png">{tr('PNG')}</option><option value="svg">{tr('SVG')}</option></select>
              </Field>
              <Field label={tr('Theme')}>
                <select value={imageTheme} onChange={(e) => setImageTheme(e.target.value as Theme)}><option value="light">{tr('Light')}</option><option value="dark">{tr('Dark')}</option></select>
              </Field>
            </div>
            <ErrorMessage error={a.error} />
            <div className="row">
              <button className="primary" disabled={a.busy}>{tr('Download picture')}</button>
              <button type="button" onClick={() => void a.run(async () => { await api.download(`${W}/diagrams/${diagramId}/export`, `${name}.json`); setOpen(false); })}>{tr('Download data as JSON')}</button>
              <button type="button" onClick={() => setOpen(false)}>{tr('Cancel')}</button>
            </div>
          </form>
        </Modal>
      )}
    </>
  );
}
