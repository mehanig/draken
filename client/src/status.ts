const TONE: Record<string, string> = {
  running: 'is-running', open: 'is-running', completed: 'is-done', done: 'is-done', cached: 'is-done',
  asking: 'is-asking', blocked: 'is-asking', failed: 'is-failed', cancelled: '', interrupted: 'is-failed',
};
/** The classes of a state's box (see DESIGN.md). A state without its own colour gets the plain box. */
export const statusClass = (state: string) => `status ${TONE[state] || ''}`.trim();
