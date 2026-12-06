import { useEffect, useRef, useState } from 'react';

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
/** Draws display-only DOT with Graphviz, which loads only when a graph is first shown. */
export function GraphCanvas({ dot, label, failure }: { dot: string; label: string; failure: string }) {
  const box = useRef<HTMLDivElement>(null), [error, setError] = useState('');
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
  return <><div className="workflow-graph-canvas" ref={box} />{error && <p role="alert">{error}</p>}</>;
}
