import type { PlanSummary, PlanView } from '../../../src/plans/types';
import type { ConnectorSettings } from '../../../src/connectors/types';
import type { ActivityWindowSettings } from '../../../src/types';
import type { Evidence, ConversationState, PreparationUsage, UsageRange, UsageBucket, CallReadiness, PiSetupStatus, AutoIndexSettings, Overview, HomeOverview, ScanResult, SyncDetail, TreeProgress } from '../types';
import type { HistoryPage, HistoryProgress, HistoryQuery, HistoryResults } from '../../../src/memory/types';

import { authorizationHeaders, clearSession } from '../auth/session';
import type { FactoryPage } from '../../../src/factory/types';
import type { SitesPage } from '../../../src/sites/types';
import type { WorkspacePage, WorkspaceRun, RunsPage, RunDetail, FactoryRepository } from '../../../src/factory/workspace-types';
import type { InboxFilter, InboxPage, InboxSummary, InboxThread, PeriodicSchedule } from '../../../src/inbox/types';

async function request<T>(path: string, method = 'GET', body?: unknown, signal?: AbortSignal): Promise<T> {
  const response = await fetch(`/api${path}`, {
    method, signal,
    headers: { 'Content-Type': 'application/json', ...authorizationHeaders() },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  if (response.status === 401) {
    clearSession();
    window.location.reload();
    throw new Error('Authentication required');
  }
  if (response.status === 204) return undefined as T;
  const data = await response.json();
  if (!response.ok) throw new Error(data.error || `Request failed (${response.status})`);
  return data as T;
}

export const factory = (before?: number, signal?: AbortSignal) => request<FactoryPage>(`/factory${before === undefined ? '' : `?before=${before}`}`, 'GET', undefined, signal);
export const prepareFactoryWorkflow = (id: string, requestId: string, retry: boolean, signal: AbortSignal) => request(`/factory/${encodeURIComponent(id)}/enrichment`, 'POST', { requestId, retry }, signal);
export const factoryWorkspaces = (signal?: AbortSignal) => request<WorkspacePage>('/factory/workspaces', 'GET', undefined, signal);
export const factoryRuns = (before?: string, signal?: AbortSignal) => request<RunsPage>(`/factory/workspaces/runs${before ? `?before=${encodeURIComponent(before)}` : ''}`, 'GET', undefined, signal);
export const factoryRun = (id: string, signal?: AbortSignal) => request<RunDetail>(`/factory/workspaces/${encodeURIComponent(id)}`, 'GET', undefined, signal);
export const workspaceLog = (id: string) => request<{ text: string }>(`/factory/workspaces/${encodeURIComponent(id)}/log`);
export const saveFactoryExecutionSettings = (maxCalls: number | null, parallelRuns: number, thinking: string) => request<void>('/factory/workspaces/settings', 'POST', { maxCalls, parallelRuns, thinking });
export const runWorkspace = (ref: string, requestId: string, workflow: { workflowId: string; inputs: Record<string, string>; allow: string[] }) => request<WorkspaceRun>('/factory/workspaces', 'POST', { ref, requestId, ...workflow });
export const workflowScript = (id: string, name: string) => request<{ text: string }>(`/factory/${id}/scripts/${encodeURIComponent(name)}`);
export const runScript = (id: string, name: string) => request<{ text: string }>(`/factory/workspaces/${encodeURIComponent(id)}/scripts/${name.split('/').map(encodeURIComponent).join('/')}`);
export const rebuildWorkflowGraph = (id: string) => request<void>(`/factory/${id}/graph/rebuild`, 'POST');
export const setWorkflowState = (id: string, action: 'disable' | 'enable' | 'delete') => request<void>(`/factory/${id}/${action}`, 'POST');
export const addWrittenWorkflow = (dot: string, scripts: Record<string, string>, repository?: string) => request<{ id: string; created: boolean; file: string }>('/factory/workflows', 'POST', { dot, scripts, repository });
export const factoryRepositories = (signal?: AbortSignal) => request<FactoryRepository[]>('/factory/repositories', 'GET', undefined, signal);
export const saveFactoryRepository = (repository: Omit<FactoryRepository, 'name'>) => request<FactoryRepository>('/factory/repositories', 'POST', repository);
export const sitesPage = (signal?: AbortSignal) => request<SitesPage>('/sites', 'GET', undefined, signal);
export const saveSitesAddress = (address: string) => request<void>('/sites/address', 'PUT', { address });
export const saveSitesModel = (model: string) => request<void>('/sites/model', 'PUT', { model });
export const setSiteOnline = (name: string, online: boolean) => request<void>(`/sites/${name}`, 'PUT', { online });
export const publishSite = (name: string) => request<void>(`/sites/${name}/publish`, 'POST');
export const discardSiteVersion = (name: string) => request<void>(`/sites/${name}/discard`, 'POST');
export const sitePreview = (name: string) => request<{ path: string }>(`/sites/${name}/preview`, 'POST');
export const deleteSite = (name: string) => request<void>(`/sites/${name}`, 'DELETE');
export const addSiteDomain = (name: string, domain: string) => request<void>(`/sites/${name}/domains`, 'POST', { domain });
export const removeSiteDomain = (name: string, domain: string) => request<void>(`/sites/${name}/domains/${encodeURIComponent(domain)}`, 'DELETE');
export const removeFactoryRepository = (path: string) => request<void>('/factory/repositories/remove', 'POST', { path });
export const cancelWorkspace = (id: string) => request<void>(`/factory/workspaces/${encodeURIComponent(id)}/cancel`, 'POST');
export const setup = (refresh = false) => request<{ pi: PiSetupStatus; data_dir: string }>(`/setup${refresh ? '?refresh=1' : ''}`);
export const preparationUsage = (range: UsageRange, bucket: UsageBucket, model: string, operation: string, signal?: AbortSignal) => {
  const query = new URLSearchParams({ range, bucket });
  if (model) query.set('model', model);
  if (operation) query.set('operation', operation);
  return request<PreparationUsage>(`/settings/preparation-usage?${query}`, 'GET', undefined, signal);
};
export const activityWindow = (days?: number | null) => request<ActivityWindowSettings>(`/settings/activity-window${days === undefined ? '' : `?days=${days ?? 'all'}`}`);
export const setActivityWindow = (days: number | null, confirmation?: string) => request<ActivityWindowSettings>('/settings/activity-window', 'PATCH', { days, confirmation });
export const autoIndexSettings = () => request<AutoIndexSettings>('/settings/auto-index');
export const setAutoIndex = (enabled: boolean) => request<AutoIndexSettings>('/settings/auto-index', 'PATCH', { enabled, summaries: true });
export const home = (before?: number) => request<HomeOverview>(`/home${before ? `?before=${before}` : ''}`);
export const startCall = (request_id: string) => request<{ sync: SyncDetail; scan: ScanResult }>('/syncs/start-call', 'POST', { request_id });
export const startChat = (request_id: string) => request<{ sync: SyncDetail; scan: ScanResult }>('/syncs/start-chat', 'POST', { request_id });
export const chat = (id: number, message: string, request_id: string) => request<SyncDetail>(`/syncs/${id}/chat/messages`, 'POST', { message, request_id });
export const recap = (id: number) => request<SyncDetail>(`/syncs/${id}/recap`, 'POST');
export const overview = () => request<Overview>('/overview');
export const scan = () => request<ScanResult>('/scan', 'POST');
export const enableAgent = (agent: string, enabled: boolean) => request<Overview>(`/agents/${encodeURIComponent(agent)}`, 'PATCH', { enabled });
export const include = (id: string, included: boolean) => request<Overview>(`/sessions/${encodeURIComponent(id)}`, 'PATCH', { included });
export const sync = (id: number) => request<SyncDetail>(`/syncs/${id}`);
export const evidenceExcerpt = (id: number, ref: string, offset: number, signal?: AbortSignal) => request<{ item: Evidence; total: number; offset: number }>(`/syncs/${id}/evidence?${new URLSearchParams({ ref, offset: String(offset) })}`, 'GET', undefined, signal);
export const conversationStatus = (id: number, signal?: AbortSignal) => request<ConversationState>(`/syncs/${id}/conversation`, 'GET', undefined, signal);
export const progress = (id: number) => request<TreeProgress>(`/syncs/${id}/progress`);
export const callReadiness = (id: number, signal?: AbortSignal) => request<CallReadiness>(`/syncs/${id}/call-readiness`, 'GET', undefined, signal);
export const chatReadiness = (id: number, signal?: AbortSignal) => request<CallReadiness>(`/syncs/${id}/chat-readiness`, 'GET', undefined, signal);
export const prepareCall = (id: number) => request<SyncDetail>(`/syncs/${id}/prepare-call`, 'POST');
export const cancel = (id: number) => request<TreeProgress>(`/syncs/${id}/cancel`, 'POST');
export const brief = (id: number) => request<SyncDetail>(`/syncs/${id}/briefing`, 'POST');
export const discuss = (id: number, message: string) => request<SyncDetail>(`/syncs/${id}/messages`, 'POST', { message });
export const historyProgress = (signal?: AbortSignal) => request<HistoryProgress>('/memory/progress', 'GET', undefined, signal);
export const searchHistory = (query: HistoryQuery, signal?: AbortSignal) => request<HistoryResults>('/memory/search', 'POST', query, signal);
export const readHistory = (ref: string, offset = 0, signal?: AbortSignal) => request<HistoryPage>(`/memory/records/${encodeURIComponent(ref)}?offset=${offset}`, 'GET', undefined, signal);
export const notes = (id: number, decisions: string, carry_forward: string) => request<SyncDetail>(`/syncs/${id}/notes`, 'PATCH', { decisions, carry_forward });
export const finish = (id: number, decisions: string, carry_forward: string) => request<SyncDetail>(`/syncs/${id}/complete`, 'POST', { decisions, carry_forward, reviewed: true });
export const discard = (id: number) => request<SyncDetail>(`/syncs/${id}/discard`, 'POST');
export const inbox = (before?: string, signal?: AbortSignal, filter?: InboxFilter) => {
  const query = new URLSearchParams();
  if (before) query.set('before', before);
  if (filter) query.set('filter', filter);
  return request<InboxPage>(`/inbox?${query}`, 'GET', undefined, signal);
};
export const inboxSummary = (signal?: AbortSignal) => request<InboxSummary>('/inbox/summary', 'GET', undefined, signal);
export const inboxThread = (id: number, signal?: AbortSignal) => request<InboxThread>(`/inbox/${id}`, 'GET', undefined, signal);
export const replyInbox = (id: number, text: string) => request<void>(`/inbox/${id}/reply`, 'POST', { text });
export const answerInbox = (id: number, approved: boolean, note: string) => request<void>(`/inbox/${id}/answer`, 'POST', { approved, note });
export const retryInbox = (id: number) => request<void>(`/inbox/${id}/retry`, 'POST');
export const cancelInbox = (id: number) => request<void>(`/inbox/${id}/cancel`, 'POST');
export const sendManualMessage = (requestId: string, title: string | undefined, body: string) => request<{ id: number }>('/connectors/inbox-manual/messages', 'POST', { requestId, title, request: body });
export const sendPeriodicMessage = (requestId: string, title: string | undefined, body: string, everyMinutes: number) =>
  request<{ id: number; messageId: number }>('/connectors/inbox-periodic/schedules', 'POST', { requestId, title, request: body, everyMinutes });
export const periodicMessages = (signal?: AbortSignal) => request<PeriodicSchedule[]>('/connectors/inbox-periodic/schedules', 'GET', undefined, signal);
export const stopPeriodic = (id: number) => request<void>(`/connectors/inbox-periodic/schedules/${id}/stop`, 'POST');
export const resumePeriodic = (id: number) => request<void>(`/connectors/inbox-periodic/schedules/${id}/resume`, 'POST');

export const setConnectorEnabled = (id: string, enabled: boolean) => request<void>(`/connectors/${id}`, 'POST', { enabled });
export const connectors = (signal?: AbortSignal) => request<ConnectorSettings[]>('/connectors', 'GET', undefined, signal);

export const plans = (signal?: AbortSignal) => request<PlanSummary[]>('/plans', 'GET', undefined, signal);
export const plan = (id: number, signal?: AbortSignal) => request<PlanView>(`/plans/${id}`, 'GET', undefined, signal);
export const requestPlan = (text: string, repository?: string) => request<{ id: number }>('/plans', 'POST', { request: text, repository });
/** An action on a plan (approve, stop, resume) or on one of its items (approve, remove, edit, move, note). */
export const planAction = (id: number, action: string, item?: string, body?: unknown) =>
  request<void>(`/plans/${id}${item ? `/items/${encodeURIComponent(item)}` : ''}/${action}`, 'POST', body);
