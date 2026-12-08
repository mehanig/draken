/** What the server tells the page about a live call. The page polls for these; `sequence` orders them. */
export type LiveEvent =
  | { type: 'connected' }
  | { type: 'ended'; reason: string }
  | { type: 'error'; error: string }
  | { type: 'sources'; evidence: string[] }
  | { type: 'message'; id: number; role: 'user' | 'assistant'; text: string; evidence: string[]; final: boolean }
  | { type: 'answer_pending'; id: number; pending: boolean; error?: string };
export type SequencedLiveEvent = LiveEvent & { sequence: number };
