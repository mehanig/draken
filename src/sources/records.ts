/** Lines of other programs' session files, after JSON.parse. Nothing about their shape is promised, so every field
 * is `unknown` until the code reading it has checked it. These types only name the fields Draken looks at, which
 * makes a mistyped field name a compile error. */
interface PiMessage {
  role?: unknown; content?: unknown; toolName?: unknown; isError?: unknown; stopReason?: unknown;
  command?: unknown; exitCode?: unknown; output?: unknown; excludeFromContext?: unknown;
}
export interface PiRecord {
  id?: unknown; type?: unknown; version?: unknown; cwd?: unknown; name?: unknown; parentId?: unknown; timestamp?: unknown;
  summary?: unknown; content?: unknown; targetId?: unknown; replacement?: unknown; message?: PiMessage;
}
export interface CodexRecord {
  type?: unknown; timestamp?: unknown;
  payload?: { id?: unknown; cwd?: unknown; history_base?: unknown; type?: unknown; role?: unknown; channel?: unknown; content?: unknown; name?: unknown;
    arguments?: unknown; output?: unknown; action?: { command?: unknown }; status?: unknown; message?: unknown };
}
export interface ClaudeRecord {
  uuid?: unknown; sessionId?: unknown; agentId?: unknown; isSidechain?: unknown; cwd?: unknown; parentUuid?: unknown; logicalParentUuid?: unknown;
  type?: unknown; subtype?: unknown; timestamp?: unknown; isCompactSummary?: unknown; isMeta?: unknown; customTitle?: unknown;
  message?: { role?: unknown; content?: unknown; stop_reason?: unknown };
}
/** One part of a message's content list, in any of the three formats. */
export interface ContentPart {
  type?: unknown; text?: unknown; name?: unknown; arguments?: { [key: string]: unknown }; input?: unknown;
  tool_use_id?: unknown; is_error?: unknown; content?: unknown;
}
