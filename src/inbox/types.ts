export type InboxStatus = 'new' | 'selecting' | 'needs_reply' | 'needs_workflow' | 'cannot_start' | 'declined' | 'queued' | 'running'
  | 'completed' | 'blocked' | 'failed' | 'cancelled' | 'interrupted';
/** Inbox list filters; each covers several statuses. */
export const INBOX_FILTERS = ['needs_you', 'working', 'stopped', 'done'] as const;
export type InboxFilter = typeof INBOX_FILTERS[number];
export interface InboxItem {
  id: number; connector: { id: string; name: string }; sender: string; title: string | null; preview: string; status: InboxStatus;
  workflowName: string | null; createdAt: string; updatedAt: string;
  /** Place in the queue (1 = next), only while queued. */
  place: number | null;
}
export interface InboxPage { items: InboxItem[]; next: string | null }
/** For the topbar: messages that need the user, and whether Factory is working on any message. */
export interface InboxSummary { attention: number; active: boolean }
export interface InboxEvent {
  id: number; author: 'user' | 'factory'; createdAt: string; text: string; costUsd: number | null;
  kind: 'reply' | 'question' | 'declined' | 'no_workflow' | 'cannot_start' | 'selected' | 'queued' | 'started' | 'finished' | 'failed' | 'interrupted' | 'cancelled';
  data: { workflowId?: string; workflowName?: string; ref?: string; inputs?: Record<string, string>; allow?: string[]; note?: string;
    runId?: string; status?: string; closest?: { id: string; name: string }[];
    /** The earlier run of this message whose changes the next run starts from. */
    continueFrom?: string };
}
export type InboxThread = InboxItem & { request: string; events: InboxEvent[];
  /** The message's latest run; the page shows it as the Runs tab does. */
  runId: string | null;
  /** While queued: the run it waits for. */
  waitingFor: { runs: { id: string; workflowName: string }[]; places: number } | null };
