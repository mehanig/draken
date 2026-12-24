import { useEffect, useRef, useState, type MouseEvent, type ReactNode } from 'react';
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
/** Colours of the drawings: Graphviz needs the values themselves. They repeat the tokens of site/carton.css and styles/index.css. */
export const INK = { line: '#16281a', block: '#fffdf5', end: '#17512c', endText: '#f8f3e4', optional: '#17512c', alarm: '#c5281c', outside: '#f4e98f', call: '#dbead0',
  changed: '#faf0ac', success: '#dbead0', fail: '#fbded5', unused: '#ece5cb', unusedText: '#6f6a4e', unusedLine: '#b9af8c', note: '#585640' };
export const DOT_HEADER = ['  bgcolor="transparent"; rankdir=TB; nodesep=0.35; ranksep=0.45',
  `  node [shape=box, fontname="Helvetica", fontsize=11, style="filled", fillcolor="${INK.block}", color="${INK.line}", fontcolor="${INK.line}", penwidth=1.4, margin="0.15,0.08"]`,
  '  edge [fontname="Helvetica", fontsize=9, arrowsize=0.7]'];

let renderer: Promise<{ renderSVGElement(dot: string): SVGSVGElement }> | undefined;
/** The link of a block in a drawing: clicking it shows the block's details under the graph. */
export const blockLink = (id: string) => `href=${quoteDot(`#block=${id}`)}, target="_self"`;
/** A block's details under the graph. */
export function BlockPanel({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  return <section className="graph-block" aria-label={`Block ${title}`}>
    <div className="graph-block-top"><strong>{title}</strong><button className="btn btn-secondary" type="button" onClick={onClose}>Close</button></div>
    <div className="graph-block-body">{children}</div>
  </section>;
}
/** A script block's script, loaded when its block is opened. */
export function ScriptText({ name, load }: { name: string; load: () => Promise<{ text: string }> }) {
  const [state, setState] = useState<{ text?: string; error?: string }>({});
  useEffect(() => {
    let live = true; setState({});
    load().then(({ text }) => { if (live) setState({ text }); }, cause => { if (live) setState({ error: cause instanceof Error ? cause.message : 'The script could not be loaded.' }); });
    return () => { live = false; };
    // Loaded again only when another script is opened.
  }, [name]);
  return state.error ? <p role="alert">{state.error}</p> : state.text === undefined ? <p className="muted small" role="status">Loading…</p> : <pre aria-label={`Script ${name.split('/').pop()}`}><code>{state.text}</code></pre>;
}
/** Draws display-only DOT with Graphviz, which loads only when a graph is first shown. The legend comes as children.
 * Full screen shows the legend and the whole graph fitted to the screen; Esc or the button closes it.
 * A click on a block (see blockLink) calls onBlock; the panel is shown under the graph. */
export function GraphCanvas({ dot, label, failure, onBlock, selected, panel, children }: { dot: string; label: string; failure: string; onBlock?: (id: string) => void; selected?: string; panel?: ReactNode; children?: ReactNode }) {
  const box = useRef<HTMLDivElement>(null), wrap = useRef<HTMLDivElement>(null), [error, setError] = useState(''), [full, setFull] = useState(false), [drawn, setDrawn] = useState(0), [wide, setWide] = useState(() => window.innerWidth >= 760);
  const openBlock = (event: MouseEvent<HTMLDivElement>) => {
    const link = (event.target as Element).closest('a'), id = (link?.getAttribute('href') ?? link?.getAttributeNS('http://www.w3.org/1999/xlink', 'href'))?.match(/^#block=(.+)$/)?.[1];
    if (!id || !onBlock) return;
    event.preventDefault(); onBlock(id);
  };
  useEffect(() => {
    let live = true;
    (renderer ||= import('@viz-js/viz').then(module => module.instance())).then(viz => {
      if (!live || !box.current) return;
      // On a wide page the graph runs left to right, which uses the width; it runs top to bottom on a narrow page,
      // or when left to right would have to be shrunk below three quarters of its size to fit.
      const room = box.current.clientWidth - 26, width = (drawn: SVGSVGElement) => drawn.viewBox.baseVal.width * 4 / 3;
      let svg = room >= 700 ? viz.renderSVGElement(dot.replace('rankdir=TB', 'rankdir=LR')) : undefined;
      if (!svg || (!full && width(svg) * 0.75 > room)) svg = viz.renderSVGElement(dot);
      svg.setAttribute('role', 'img'); svg.setAttribute('aria-label', label);
      box.current.replaceChildren(svg); setError(''); setDrawn(count => count + 1);
    }).catch(() => { if (live) setError(failure); });
    return () => { live = false; };
  }, [dot, label, failure, full, wide]);
  // Drawn again when the page becomes wide or narrow, such as when a phone is turned.
  useEffect(() => {
    const resize = () => setWide(window.innerWidth >= 760);
    window.addEventListener('resize', resize); return () => window.removeEventListener('resize', resize);
  }, []);
  // The open block is marked in the drawing.
  useEffect(() => {
    for (const node of box.current?.querySelectorAll('g.node') || []) {
      const link = node.querySelector('a'), href = link?.getAttribute('href') ?? link?.getAttributeNS('http://www.w3.org/1999/xlink', 'href');
      node.classList.toggle('is-selected', !!selected && href === `#block=${selected}`);
    }
  }, [selected, drawn]);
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
    <div className="workflow-graph-canvas" ref={box} onClick={openBlock} />{error && <p role="alert">{error}</p>}
    {panel}
  </div>;
}
