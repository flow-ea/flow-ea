import { getNodesBounds, getViewportForBounds, type Node } from '@xyflow/react';
import { toPng, toSvg } from 'html-to-image';
import { saveBlob } from '../api';
import { apply, TOKENS, type Theme } from '../theme';
import { tr } from '../i18n';

const MAX_SIZE = 8000;
const dataUrlToBlob = async (url: string) => (await fetch(url)).blob();

/** Controls that belong on screen and not in a picture. */
const printable = (el: HTMLElement) => {
  const c = el.classList;
  return !c?.contains('react-flow__handle') && !c?.contains('react-flow__resize-control') && !c?.contains('drill') && !c?.contains('context-toolbar');
};

/**
 * Draws with the requested theme switched on for a moment, because the capture copies the colours
 * in use at that instant, then restores the user's theme.
 */
async function capture(el: HTMLElement, format: 'png' | 'svg', theme: Theme, current: Theme, options: Parameters<typeof toPng>[1]) {
  const render = format === 'png' ? toPng : toSvg;
  apply(theme);
  try {
    return await render(el, { backgroundColor: TOKENS[theme].canvas, filter: printable, cacheBust: false, ...options });
  } finally {
    apply(current);
  }
}

/** Saves the whole diagram, whatever part of it is on screen (12.7). */
export async function exportDiagramImage(nodes: Node[], format: 'png' | 'svg', theme: Theme, current: Theme, name: string) {
  const viewport = document.querySelector<HTMLElement>('.react-flow__viewport');
  if (!viewport || nodes.length === 0) throw new Error(tr('There is nothing on this diagram to export yet'));
  const bounds = getNodesBounds(nodes);
  const padding = 40;
  const width = Math.min(MAX_SIZE, Math.ceil(bounds.width + padding * 2));
  const height = Math.min(MAX_SIZE, Math.ceil(bounds.height + padding * 2));
  const v = getViewportForBounds(bounds, width, height, 0.05, 1, padding / Math.max(width, height));
  const url = await capture(viewport, format, theme, current, {
    width, height, pixelRatio: format === 'png' ? 2 : 1,
    style: { width: `${width}px`, height: `${height}px`, transform: `translate(${v.x}px, ${v.y}px) scale(${v.zoom})`, transformOrigin: '0 0' },
  });
  await saveBlob(await dataUrlToBlob(url), `${name}.${format}`);
}

/** Saves a matrix or catalogue as it stands on the page. */
export async function exportElementImage(el: HTMLElement, format: 'png' | 'svg', theme: Theme, current: Theme, name: string) {
  const url = await capture(el, format, theme, current, { pixelRatio: format === 'png' ? 2 : 1, backgroundColor: TOKENS[theme].panel });
  await saveBlob(await dataUrlToBlob(url), `${name}.${format}`);
}
