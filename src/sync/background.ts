import { getDb } from '../db/schema';
import { recordPreparationError, recordUnreadableSessions } from './preparation-errors';
import { getDataDir } from '../data-dir';
import { sourceStamps, loadSourceCheckpoint } from '../memory/stamps';
import { scanSessions } from './collector';
import { availableCount } from './store';
import { activity } from './activity';
import { HttpError } from '../errors';
import { historyProgress, historyReadiness, prepareHistory } from '../memory/service';
import { expireConversations } from './conversation';
import { registerUpdateStatus } from './update-status';
import type { AutoIndexSettings } from '../types';
import { cancelSummaryPreparation, configureAutoSummary, summaryPreparationSettings, warmSummaryCache } from './summary-preparation';

const CHECK_MS = 60_000, RETRY_MS = 5 * 60_000, BATCH = 1;
type State = Pick<AutoIndexSettings, 'phase' | 'pending_records' | 'last_completed_at' | 'error' | 'error_operation'>;
interface Operations {
  enabled(): boolean; idle(): boolean; now(): number;
  expire?(now: number): void;
  needsPreparation?(): boolean;
  scan(signal: AbortSignal): Promise<{ warnings: string[] }>;
  stamp(before: string): Map<string, string>;
  baseline(): Map<string, string> | undefined;
  prepare(before: string, signal: AbortSignal): Promise<void>;
  prepareSummaries?(signal: AbortSignal): Promise<void>;
  completed(at: string): void;
  reportError?(operation: string, error: unknown): void;
}
const initial = (): State => ({ phase: 'off', pending_records: 0, last_completed_at: null, error: '' });

/** One cancellable owner for discovery, local indexing and automatic
 * summary cache preparation. It never creates snapshots or final briefings. */
class AutoIndexer {
  state = initial();
  private retryAt = 0;
  private pausedUntil = 0;
  private life?: AbortController;
  private job?: Promise<void>;
  constructor(private ops: Operations) {}
  async tick(): Promise<void> {
    this.ops.expire?.(this.ops.now());
    if (this.job) return this.job;
    if (!this.ops.enabled()) { this.state.phase = 'off'; return; }
    if (!this.ops.idle()) { this.state.phase = 'paused'; return; }
    if (this.ops.now() < this.pausedUntil) return;
    const life = new AbortController(); this.life = life;
    this.job = this.run(life.signal).finally(() => { this.life = undefined; this.job = undefined; });
    return this.job;
  }
  pause() {
    this.pausedUntil = Math.max(this.pausedUntil, this.ops.now() + CHECK_MS);
    this.life?.abort(); this.state.phase = this.life ? 'stopping' : this.ops.enabled() ? 'paused' : 'off';
  }
  async stop() { this.pause(); await this.job; }
  retry() { this.retryAt = 0; this.pausedUntil = 0; this.state.error = ''; this.state.error_operation = undefined; if (!this.job) this.state.phase = this.ops.enabled() ? 'waiting' : 'off'; }
  private async run(signal: AbortSignal) {
    try {
      if (this.ops.now() < this.retryAt) return;
      this.state.phase = 'scanning'; this.state.error = ''; this.state.error_operation = undefined;
      const scanned = await this.ops.scan(signal);
      if (signal.aborted || !this.ops.enabled()) return;
      if (scanned.warnings.length) throw new Error('Scan incomplete');
      const before = new Date(this.ops.now()).toISOString();
      const baseline = this.ops.baseline();
      const current = this.ops.stamp(before);
      let changed = 0;
      for (const [key, value] of current) if (baseline?.get(key) !== value) changed++;
      if (baseline) for (const key of baseline.keys()) if (!current.has(key)) changed++;
      this.state.pending_records = changed;
      if (!this.ops.idle()) { this.state.phase = 'paused'; return; }
      if (changed >= BATCH || this.ops.needsPreparation?.()) {
        this.state.phase = 'indexing';
        await this.ops.prepare(before, signal);
        if (signal.aborted || !this.ops.enabled()) return;
        const completed = new Date(this.ops.now()).toISOString();
        this.ops.completed(completed);
        this.state = { phase: 'waiting', pending_records: 0, last_completed_at: completed, error: '' };
      }
    } catch (error) {
      if (!signal.aborted && error instanceof HttpError && error.status === 409) {
        this.state.phase = 'paused'; this.pausedUntil = this.ops.now() + CHECK_MS;
      } else if (!signal.aborted) {
        const operation = this.state.phase === 'scanning' ? 'History discovery' : this.state.phase === 'indexing' ? 'Local indexing' : 'Model preparation';
        this.state.phase = 'waiting'; this.state.error = '';
        this.ops.reportError?.(operation, error);
        this.retryAt = this.ops.now() + RETRY_MS;
      }
    } finally {
      if (signal.aborted || !this.ops.enabled()) this.state.phase = this.ops.enabled() ? 'paused' : 'off';
      else if (!this.ops.idle() || this.ops.now() < this.pausedUntil) this.state.phase = 'paused';
      else {
        this.state.phase = 'waiting';
        try { await this.ops.prepareSummaries?.(signal); }
        catch (error) { if (!signal.aborted) this.ops.reportError?.('Model preparation', error); }
        finally { this.state.phase = signal.aborted ? (this.ops.enabled() ? 'paused' : 'off') : 'waiting'; }
      }
    }
  }
}

export function createAutoIndexer(ops: Operations) { return new AutoIndexer(ops); }

const enabled = () => (getDb().prepare("SELECT value FROM sync_settings WHERE key='auto_index'").get() as { value: string } | undefined)?.value === 'true';
let worker: AutoIndexer | undefined, timer: NodeJS.Timeout | undefined;
let unregisterStatus: (() => void) | undefined;
export function startBackgroundIndexing() {
  if (timer) return;
  worker ||= createAutoIndexer({ enabled, idle: () => activity.backgroundIdle && !historyProgress().active && !historyProgress().queued,
    reportError: (operation, error) => recordPreparationError(undefined, 'local-preparation', operation, error, undefined, {}, 2),
    now: Date.now, expire: expireConversations, needsPreparation: () => !historyReadiness().ready,
    scan: scanSessions, stamp: before => sourceStamps(getDb(), before), baseline: () => loadSourceCheckpoint(getDataDir()), prepare: async (before, signal) => { recordUnreadableSessions((await prepareHistory(before, signal, true)).unreadable); },
    prepareSummaries: signal => warmSummaryCache(signal, () => { if (worker) worker.state.phase = 'summarizing'; }),
    completed: at => { getDb().prepare("INSERT INTO sync_settings(key,value) VALUES ('auto_last_completed',?) ON CONFLICT(key) DO UPDATE SET value=excluded.value").run(at); } });
  const owner = worker;
  unregisterStatus = registerUpdateStatus(() => owner.state);
  timer = setInterval(() => { void worker?.tick().catch(() => {
    if (worker) { worker.state.phase = 'error'; worker.state.error_operation = 'Background scheduling'; worker.state.error = 'Background scheduling failed. The cause could not be identified.'; }
  }); }, CHECK_MS); timer.unref();
}
export async function stopBackgroundIndexing() {
  clearInterval(timer); timer = undefined;
  const prior = worker, unregister = unregisterStatus;
  await Promise.all([prior?.stop(), cancelSummaryPreparation()]);
  unregister?.();
  if (unregisterStatus === unregister) unregisterStatus = undefined;
  if (!timer && worker === prior) worker = undefined;
}
export function refreshBackgroundPreparation() {
  startBackgroundIndexing(); worker!.retry();
  void worker!.tick().catch(() => { if (worker) { worker.state.phase = 'error'; worker.state.error_operation = 'Background scheduling'; worker.state.error = 'Background scheduling failed. The cause could not be identified.'; } });
}
export async function yieldBackgroundIndexing() { await Promise.all([worker?.stop(), cancelSummaryPreparation()]); }
export function autoIndexSettings(): AutoIndexSettings {
  const on = enabled(), summary = summaryPreparationSettings();
  const last = getDb().prepare("SELECT value FROM sync_settings WHERE key='auto_last_completed'").get() as { value: string } | undefined;
  return { enabled: on, summary_enabled: summary.enabled, summary, check_seconds: CHECK_MS / 1000, batch_records: BATCH, pending_entries: availableCount(),
    ...(worker?.state || initial()), last_completed_at: worker?.state.last_completed_at || last?.value || null, ...(!on && worker?.state.phase !== 'stopping' ? { phase: 'off' as const }
      : on && (!worker || worker.state.phase === 'off') ? { phase: 'waiting' as const } : {}),
    indexing_error: ['History discovery', 'Local indexing'].includes(worker?.state.error_operation || '') ? worker?.state.error || '' : '' };
}
export function setAutoIndex(value: unknown, withSummaries = true): AutoIndexSettings {
  if (typeof value !== 'boolean') throw new HttpError(400, 'enabled must be a boolean');
  getDb().transaction(() => {
    getDb().prepare("INSERT INTO sync_settings(key,value) VALUES ('auto_index',?) ON CONFLICT(key) DO UPDATE SET value=excluded.value").run(String(value));
    if (withSummaries) configureAutoSummary(value);
  })();
  startBackgroundIndexing();
  if (!value) { worker!.pause(); void cancelSummaryPreparation(); } else worker!.retry();
  return autoIndexSettings();
}

export function setAutoSummary(value: unknown) {
  configureAutoSummary(value);
  startBackgroundIndexing();
  worker!.pause();
  if (value) worker!.retry();
  return summaryPreparationSettings();
}
