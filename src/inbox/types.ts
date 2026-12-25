export type InboxStatus = 'new' | 'selecting' | 'needs_reply' | 'needs_workflow' | 'cannot_start' | 'declined' | 'queued' | 'running'
  | 'completed' | 'blocked' | 'failed' | 'cancelled' | 'interrupted';
/** Inbox list filters; each covers several statuses. */
export const INBOX_FILTERS = ['needs_you', 'working', 'stopped', 'done', 'periodic'] as const;
export type InboxFilter = typeof INBOX_FILTERS[number];
/** How often a repeating message may run, in minutes. The shortest is 10 minutes. */
export const PERIODIC_INTERVALS = [10, 30, 60, 360, 720, 1440, 10080] as const;
export const PERIODIC_MINIMUM_MINUTES = 10;
/** The repeating message an Inbox message came from. */
export interface Periodic {
  id: number; everyMinutes: number; active: boolean;
  /** When the next message is due. It is skipped while `waiting`. */
  nextAt: string;
  /** Its latest message is still being worked on or waits for the user, so the next one is not sent. */
  waiting: boolean;
}
/** A repeating message as listed with the Periodic filter. */
export interface PeriodicSchedule extends Periodic { title: string | null; preview: string; lastMessageId: number | null }
export interface InboxItem {
  id: number; connector: { id: string; name: string }; sender: string; title: string | null; preview: string; status: InboxStatus;
  workflowName: string | null; createdAt: string; updatedAt: string;
  /** The name of the repository the work is in, once known. Not set while Factory runs in one repository only. */
  repository: string | null;
  /** Place in the queue (1 = next), only while queued. */
  place: number | null;
  /** Set when the Periodic connector sent this message. */
  periodic: Periodic | null;
}
export interface InboxPage { items: InboxItem[]; next: string | null }
/** For the topbar: messages that need the user, and whether Factory is working on any message. */
export interface InboxSummary { attention: number; active: boolean }
export interface InboxEvent {
  id: number; author: 'user' | 'factory'; createdAt: string; text: string; costUsd: number | null;
  kind: 'reply' | 'question' | 'declined' | 'no_workflow' | 'cannot_start' | 'selected' | 'queued' | 'started' | 'finished' | 'failed' | 'interrupted' | 'cancelled';
  data: { workflowId?: string; workflowName?: string;
    /** On a chosen workflow: the folder of the repository it runs in. */
    repository?: string; ref?: string; inputs?: Record<string, string>; allow?: string[]; note?: string;
    runId?: string; status?: string; closest?: { id: string; name: string }[];
    /** The earlier run of this message whose changes the next run starts from. */
    continueFrom?: string;
    /** On a question from a run (`runId`): the question block that waits for an answer, and which visit of it. On the reply to it: what was decided. */
    ask?: { block: string; label: string; visit: number }; approved?: boolean;
    /** On the question of a message that starts nothing until the user approves it. */
    beforeStart?: boolean;
    /** On an entry about a run that the message's run started in another repository at a call block (`runId`): the message's run.
     * Such a run's `queued`, `started`, `finished` and `failed` entries say what happened to it; the thread's state follows the message's run. */
    firstRun?: string };
}
export type InboxThread = InboxItem & { request: string; events: InboxEvent[];
  /** What the connector knew that the work may need; shown with the request, never treated as the request. */
  context: string | null;
  /** The message's latest run; the page shows it as the Runs tab does. */
  runId: string | null;
  /** Set while a going run waits at a question block, or while the message waits for approval before any work: the thread is answered with Approve or Reject, not with a reply. */
  ask: { label: string } | null;
  /** Set when the message does an item of a plan. */
  plan: { id: number; key: string } | null;
  /** While queued: the run it waits for. */
  waitingFor: { runs: { id: string; workflowName: string }[]; places: number } | null };
