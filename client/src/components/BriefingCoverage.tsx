import type { BriefingCoverage as Coverage } from '../types';

const day = (iso: string | null) => iso ? new Date(iso).toLocaleDateString(undefined, { month: 'short', day: 'numeric' }) : '?';
const span = (from: string | null, to: string | null) => day(from) === day(to) ? day(from) : `${day(from)} – ${day(to)}`;
const name = (path: string) => path.split(/[\\/]/).filter(Boolean).pop() || path;

/** Measured coverage, saved when the briefing was written. Older briefings have none. */
export function BriefingCoverage({ coverage }: { coverage?: Coverage | null }) {
  if (!coverage) return null;
  const { snapshot, detail } = coverage;
  const earlier = Boolean(snapshot.from && detail.from && Date.parse(detail.from) - Date.parse(snapshot.from) > 86_400_000);
  return <p className="small muted" aria-label="Briefing coverage">
    Detail from {detail.entries.toLocaleString()} of {snapshot.entries.toLocaleString()} entries, {span(detail.from, detail.to)}.
    {' '}This sync covers {span(snapshot.from, snapshot.to)}: {snapshot.projects.map(p => `${name(p.path)} ${p.entries.toLocaleString()}`).join(' · ')}.
    {earlier && ' Earlier work is only summarized here; ask about it to search the original records.'}
  </p>;
}
