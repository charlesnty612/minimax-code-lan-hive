// Fold one stream frame's reply content into the reply slice's observed
// records: the pure accumulation the control-plane reducer no longer does.
// Only content moves here; phase, lease and cursor stay in features/turn.

import type { WebuiStreamFrame } from "../../../../shared/contracts/stream.js";
import { recordValue } from "../../../contracts/value-readers.js";
import type { ReplyObservedRecord, ReplyStreamState } from "../contracts/reply-stream.js";

function text(value: Record<string, unknown>, keys: readonly string[]): string {
  for (const key of keys)
    if (typeof value[key] === "string") return value[key] as string;
  return "";
}

function usageRecord(value: Record<string, unknown>): Record<string, unknown> | undefined {
  const direct = value.usage ?? value.Usage;
  if (direct && typeof direct === "object" && !Array.isArray(direct))
    return direct as Record<string, unknown>;
  const data = recordValue(value.data);
  if (data) {
    const nested = data.usage ?? data.Usage;
    if (nested && typeof nested === "object" && !Array.isArray(nested))
      return nested as Record<string, unknown>;
  }
  return undefined;
}

function contextUsageRecord(value: Record<string, unknown>): Record<string, unknown> | undefined {
  const direct = value.context_usage ?? value.contextUsage;
  return direct && typeof direct === "object" && !Array.isArray(direct)
    ? direct as Record<string, unknown>
    : undefined;
}

function upsertRecord(
  records: readonly ReplyObservedRecord[],
  value: Record<string, unknown>,
  chunk: boolean,
): readonly ReplyObservedRecord[] {
  const id = text(value, ["msg_id", "msgId", "id"]) || `anonymous-${records.length}`;
  const answer = text(value, ["msg_content", "msgContent", "content"]);
  const thinking = text(value, [
    "thinking_content", "thinkingContent", "thinking",
    "reasoning_content", "reasoningContent", "thought_content",
  ]);
  const directCalls = value.tool_calls ?? value.toolCalls;
  const calls = Array.isArray(directCalls) ? directCalls as readonly Record<string, unknown>[] : undefined;
  const parts = Array.isArray(value.parts)
    ? value.parts.filter((item): item is Record<string, unknown> => !!recordValue(item))
    : undefined;
  const usage = usageRecord(value);
  const contextUsage = contextUsageRecord(value);
  const sourceMessageId = text(value, ["source_message_id", "sourceMessageId"]) || undefined;
  const index = records.findIndex((record) => record.id === id);
  if (index < 0)
    return [
      ...records,
      {
        id,
        ...(sourceMessageId ? { sourceMessageId } : {}),
        answer,
        thinking,
        ...(calls ? { toolCalls: calls } : {}),
        ...(parts ? { parts } : {}),
        ...(usage ? { usage } : {}),
        ...(contextUsage ? { contextUsage } : {}),
        ...(id.startsWith("msg-user-") ? { role: "user" as const } : {}),
      },
    ];
  const previous = records[index]!;
  if (
    !chunk && !calls && !usage && !parts && !contextUsage &&
    (!sourceMessageId || sourceMessageId === previous.sourceMessageId) &&
    previous.answer === answer && previous.thinking === thinking
  ) return records;
  const next = [...records];
  next[index] = {
    id,
    ...(sourceMessageId || previous.sourceMessageId
      ? { sourceMessageId: sourceMessageId ?? previous.sourceMessageId }
      : {}),
    answer: chunk ? previous.answer + answer : answer || previous.answer,
    thinking: chunk ? previous.thinking + thinking : thinking || previous.thinking,
    ...(calls || previous.toolCalls ? { toolCalls: calls ?? previous.toolCalls } : {}),
    ...(parts || previous.parts ? { parts: parts ?? previous.parts } : {}),
    ...(usage || previous.usage ? { usage: usage ?? previous.usage } : {}),
    ...(contextUsage || previous.contextUsage
      ? { contextUsage: contextUsage ?? previous.contextUsage }
      : {}),
    ...(previous.role ? { role: previous.role } : {}),
    ...(previous.timestamp !== undefined ? { timestamp: previous.timestamp } : {}),
    ...(previous.isGoal ? { isGoal: true } : {}),
  };
  return next;
}

function parseFrameEvent(frame: WebuiStreamFrame): Record<string, unknown> | undefined {
  const payload = frame.dataJson?.trim();
  if (!payload || payload === "[DONE]") return undefined;
  try {
    return recordValue(JSON.parse(payload)) ?? undefined;
  } catch {
    return undefined;
  }
}

/** Reduce one stream frame into the reply slice; foreign frames return the same slice. */
export function reduceReplyStreamFrame(
  state: ReplyStreamState,
  frame: WebuiStreamFrame,
): ReplyStreamState {
  const event = parseFrameEvent(frame);
  if (!event) return state;
  const type = event.type;
  if (type === 2 || type === "agent_message") {
    const message = recordValue(event.agent_message) ?? recordValue(event.agentMessage);
    if (!message) return state;
    const nestedMessages = Array.isArray(message.messages) ? message.messages : undefined;
    const records = nestedMessages
      ? nestedMessages.reduce(
          (all, item) => recordValue(item) ? upsertRecord(all, recordValue(item)!, false) : all,
          state.records,
        )
      : upsertRecord(state.records, message, false);
    return records === state.records ? state : { ...state, records };
  }
  if (type === 6 || type === "agent_message_chunk") {
    const message =
      recordValue(event.agent_message_chunk) ?? recordValue(event.agentMessageChunk);
    if (!message) return state;
    const records = upsertRecord(state.records, message, true);
    return records === state.records ? state : { ...state, records };
  }
  return state;
}
