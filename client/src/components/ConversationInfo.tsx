import type { ConversationState } from '../types';

export function ConversationInfo({ state, unavailable = false }: { state?: ConversationState; unavailable?: boolean }) {
  if (!state && !unavailable) return null;
  const label = state?.ended_at ? 'Session ended' : unavailable ? 'Update status unavailable' : state ? {
    up_to_date: 'Up to date', preparing: 'Preparing new info…', new_info: 'New info ready',
    paused: 'Live updates paused', error: 'Updates unavailable',
  }[state.update_state] : 'Update status unavailable';
  const detail = state?.ended_at ? 'This session has ended. The transcript is kept.'
    : state?.error || 'New information is used from your next message.';
  return <span className="small muted conversation-info" role="status" aria-label="Conversation updates" title={detail}>
    <span aria-hidden="true">{state?.update_state === 'preparing' ? '◌' : '●'}</span> {label}
  </span>;
}
