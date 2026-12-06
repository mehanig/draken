import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Maximize2, Minimize2 } from 'lucide-react';

const escapeDot = (value: string) => value.replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/\r?\n/g, ' ');
export const quoteDot = (value: string) => `"${escapeDot(value)}"`;
/** A label wrapped at word boundaries so wide boxes stay readable; extra lines are appended as they are. */
export const labelDot = (text: string, extra: string[] = [], width = 26) => `"${[...text.split(/\s+/).reduce<string[]>((lines, word) => {
  const last = lines[lines.length - 1];
  if (last !== undefined && (last + ' ' + word).length <= width) lines[lines.length - 1] = last + ' ' + word; else lines.push(word);
  return lines;
}, []), ...extra].map(escapeDot).join('\\n')}"`;
/** The first words of a long workflow name, to fit in a box; the full name goes in the tooltip. */
export const shortName = (name: string, width = 36) => name.length <= width ? name : `${name.slice(0, name.lastIndexOf(' ', width) > 12 ? name.lastIndexOf(' ', width) : width)}…`;
export const DOT_HEADER = ['  bgcolor="transparent"; rankdir=TB; nodesep=0.35; ranksep=0.45',
  '  node [shape=box, fontname="Helvetica", fontsize=11, style="filled", fillcolor="#f2f0e9", color="#111111", fontcolor="#111111", penwidth=1.4, margin="0.15,0.08"]',
  '  edge [fontname="Helvetica", fontsize=9, arrowsize=0.7]'];

let renderer: Promise<{ renderSVGElement(dot: string): SVGSVGElement }> | undefined;
/** Draws display-only DOT with Graphviz, which loads only when a graph is first shown. The legend comes as children.
 * Full screen shows the legend and the whole graph fitted to the screen; Esc or the button closes it. */
export function GraphCanvas({ dot, label, failure, children }: { dot: string; label: string; failure: string; children?: ReactNode }) {
  const box = useRef<HTMLDivElement>(null), wrap = useRef<HTMLDivElement>(null), [error, setError] = useState(''), [full, setFull] = useState(false);
  useEffect(() => {
    let live = true;
    (renderer ||= import('@viz-js/viz').then(module => module.instance())).then(viz => {
      if (!live || !box.current) return;
      const svg = viz.renderSVGElement(dot);
      svg.setAttribute('role', 'img'); svg.setAttribute('aria-label', label);
      box.current.replaceChildren(svg); setError('');
    }).catch(() => { if (live) setError(failure); });
    return () => { live = false; };
  }, [dot, label, failure]);
  useEffect(() => {
    // Browser full screen where available; otherwise the same view as a page overlay, closed with Esc.
    const change = () => setFull(document.fullscreenElement === wrap.current);
    const escape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      if (document.fullscreenElement === wrap.current) void document.exitFullscreen(); else if (!document.fullscreenElement) setFull(false);
    };
    document.addEventListener('fullscreenchange', change); document.addEventListener('keydown', escape);
    return () => { document.removeEventListener('fullscreenchange', change); document.removeEventListener('keydown', escape); };
  }, []);
  const toggle = async () => {
    if (full) { if (document.fullscreenElement) await document.exitFullscreen(); else setFull(false); return; }
    try { await wrap.current!.requestFullscreen(); } catch { setFull(true); }
  };
  return <div className={`graph-canvas-wrap${full ? ' is-full' : ''}`} ref={wrap}>
    <div className="graph-canvas-top">{children}
      <button className="btn btn-secondary graph-full-button" type="button" onClick={() => void toggle()}>{full ? <><Minimize2 size={14} aria-hidden="true" />Exit full screen</> : <><Maximize2 size={14} aria-hidden="true" />Full screen</>}</button></div>
    <div className="workflow-graph-canvas" ref={box} />{error && <p role="alert">{error}</p>}
  </div>;
}
