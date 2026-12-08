import { createHash } from 'crypto';
import type { Evidence } from '../types';
import type { ContentPart, PiRecord } from '../sources/records';

export function digest(value: string | Buffer): string {
  return createHash('sha256').update(value).digest('hex');
}

const sourceKeys = new WeakMap<Evidence, { event: string; text: string; key: string }>();
export function sourceKey(item: Evidence): string {
  if (item.unavailable && /^K[a-f0-9]{20}$/.test(item.source_key || '')) return item.source_key!;
  const saved = sourceKeys.get(item);
  if (saved?.event === item.event_key && saved.text === item.text) return saved.key;
  const key = `K${digest(JSON.stringify([item.event_key, item.text])).slice(0, 20)}`;
  sourceKeys.set(item, { event: item.event_key, text: item.text, key });
  return key;
}

/** Canonical citations use E first, then the first known C. Extra physical
 * dependencies remain separately stored/verified; they never replace a ref. */
export function sourceRepresentatives(items: readonly Evidence[], context: readonly Evidence[] = []): Map<string, Evidence> {
  const sources = new Map<string, Evidence>();
  for (const item of [...items, ...context]) {
    const key = sourceKey(item);
    if (!sources.has(key)) sources.set(key, item);
  }
  return sources;
}

/** pi records a skill call as a user message: <skill name="X" location="…/SKILL.md">instructions</skill>, then any request.
 * Models get the fact of the call and the request, not the skill's instructions. Stored text and pointers are unchanged. */
const SKILL_CALL = /^<skill name="([A-Za-z0-9._-]{1,80})" location="([^"\n]{1,500})">[\s\S]*?(?:<\/skill>|\n\[excerpt truncated\]$|$)/;
export function compactSkillCall(text: string): string {
  const match = SKILL_CALL.exec(text);
  if (!match) return text;
  const rest = text.slice(match[0].length).trim();
  return `Used skill "${match[1]}" (${match[2]}). Its instructions are omitted here.${rest ? `\n${rest}` : ''}`;
}

/** Text for a field another program wrote. Text, numbers and true/false are kept; anything else, such as an object
 * or a list, becomes the fallback. Turning an arbitrary object into text can throw, so it is never attempted. */
export const plainText = (value: unknown, fallback = ''): string =>
  typeof value === 'string' ? value || fallback : typeof value === 'number' || typeof value === 'boolean' ? String(value) : fallback;

export type NormalizationVersion = 1 | 2;
/** Version 1 is read-only compatibility for existing evidence, never new imports.
 * Keep these recipes stable: pointers must reconstruct exactly their old view.
 * Best-effort minimization, NOT a guarantee of secret-free text. */
export function cleanText(value: string, limit = 6000, version: NormalizationVersion = 2): string {
  if (version !== 1 && version !== 2) throw new Error('Unknown evidence normalization version');
  let clean = value
    .replace(/\u001b\[[0-?]*[ -/]*[@-~]/g, '')
    .replace(/-----BEGIN [^-]*PRIVATE KEY-----[\s\S]*?-----END [^-]*PRIVATE KEY-----/g, '[private key redacted]')
    .replace(/\b(?:sk-(?:proj-)?[A-Za-z0-9_-]{16,}|gh[pousr]_[A-Za-z0-9_]{20,}|github_pat_[A-Za-z0-9_]{20,})\b/g, '[token redacted]')
    .replace(/\bBearer\s+[A-Za-z0-9._~+/-]+=*/gi, 'Bearer [redacted]');
  if (version === 2) clean = clean.replace(/(\b(?:password|api[_-]?key|access[_-]?token|secret)\b(?:\*\*|__)?\s*[:=](?:\*\*|__)?\s*`)[^`\r\n]{6,}(`)/gi, '$1[redacted]$2');
  clean = clean.replace(/(\b(?:[a-z0-9]+_)*(?:authorization|api[_-]?key|access[_-]?token|password|secret|secret_access_key)\b["']?\s*[:=]\s*["']?)([^\s"',}]{6,})/gi, '$1[redacted]')
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '');
  return clean.length > limit ? `${clean.slice(0, limit)}\n[excerpt truncated]` : clean;
}

function contentText(content: unknown, version: NormalizationVersion): string {
  if (typeof content === 'string') return cleanText(content, 6000, version);
  if (!Array.isArray(content)) return '';
  const blocks: string[] = [];
  for (const block of content as (ContentPart | null)[]) {
    if (!block || typeof block !== 'object') continue;
    if (block.type === 'text' && typeof block.text === 'string') blocks.push(block.text);
    if (block.type === 'toolCall') {
      const args = block.arguments || {};
      const selected: Record<string, unknown> = {};
      for (const key of ['path', 'file_path', 'command', 'pattern', 'query', 'description']) {
        const value = args[key];
        if (typeof value === 'string') selected[key] = cleanText(value, 1200, version);
      }
      blocks.push(`Tool requested: ${plainText(block.name, 'unknown')} ${JSON.stringify(selected)}`);
    }
  }
  return cleanText(blocks.join('\n'), 6000, version);
}

export interface NormalizedEntry {
  entry_id: string;
  parent_id: string | null;
  timestamp: string;
  type: string;
  role: string;
  text: string;
  event_key: string;
  is_activity: number;
  target_id: string | null;
  replacement: string | null;
}

export function normalizeEntry(entry: PiRecord | null | undefined, version: NormalizationVersion = 2): NormalizedEntry | null {
  if (!entry || typeof entry.id !== 'string' || typeof entry.type !== 'string') return null;
  const type = entry.type;
  let role = type;
  let text = '';
  let isActivity = false;
  if (type === 'message' && entry.message) {
    const message = entry.message;
    role = plainText(message.role, 'unknown');
    if (['user', 'assistant', 'toolResult', 'custom'].includes(role)) {
      text = contentText(message.content, version);
      if (role === 'toolResult' && text) {
        text = `Tool result (${plainText(message.toolName, 'unknown')}; ${message.isError ? 'error' : 'not flagged as error'}):\n${text}`;
      }
      if (role === 'assistant' && ['error', 'aborted', 'length'].includes(message.stopReason as string)) {
        text += `\n[Assistant stop reason: ${message.stopReason}]`;
      }
    } else if (role === 'bashExecution' && !message.excludeFromContext) {
      text = cleanText(`Command: ${plainText(message.command)}\nExit code: ${plainText(message.exitCode, 'unknown')}\n${plainText(message.output)}`, 6000, version);
    }
    isActivity = Boolean(text);
  } else if (type === 'custom_message') {
    text = contentText(entry.content, version);
    isActivity = Boolean(text);
  } else if (type === 'compaction' || type === 'branch_summary') {
    text = cleanText(typeof entry.summary === 'string' ? entry.summary : '', 6000, version);
  }
  const timestamp = typeof entry.timestamp === 'string' ? entry.timestamp : '';
  const parentId = typeof entry.parentId === 'string' ? entry.parentId : null;
  return {
    entry_id: entry.id,
    parent_id: parentId,
    timestamp,
    type,
    role,
    text: cleanText(text, 6000, version),
    event_key: digest(JSON.stringify([entry.id, parentId, timestamp, type, role, text])),
    is_activity: Number(isActivity),
    target_id: type === 'context_edit' && typeof entry.targetId === 'string' ? entry.targetId : null,
    replacement: type === 'context_edit' && entry.replacement !== null ? contentText(entry.replacement, version) : null,
  };
}
