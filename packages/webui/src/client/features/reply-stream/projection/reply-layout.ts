// The live reply layout: merge durable history, observed reply records and
// queued sends into one ordered message list, then build the same immutable
// ReplyTurn rows the settled path uses, plus the per-turn live execution facts.

import type {
  WebuiClientMessage,
  WebuiClientMessagePage,
  WebuiQueueSend,
} from "../../transcript/contracts/message-view.js";
import type { TurnStreamPhase } from "../../turn/contracts/turn-stream.js";
import type {
  ReplyObservedRecord,
  ReplyTurnLive,
} from "../contracts/reply-stream.js";
import type { ReplyTurn } from "../contracts/reply-model.js";
import { hasHiddenRunningPtcProgram, type WebuiPtcToolPart } from "./ptc-blocks.js";
import { buildReplyTurns } from "./reply-blocks.js";

export interface ReplyLayoutInput {
  readonly sessionId: string;
  readonly visiblePage: WebuiClientMessagePage;
  readonly records: readonly ReplyObservedRecord[];
  readonly retainedMessages?: readonly ReplyObservedRecord[];
  readonly queueSends?: readonly WebuiQueueSend[];
  readonly phase: TurnStreamPhase;
  readonly status?: string;
  readonly messageSource?: "stream" | "history";
  readonly processingStartedAtMs?: number;
  readonly loading: boolean;
  readonly error?: string;
  /** Skip reveal animation for this commit (burst coalescing or reduced motion). */
  readonly revealSettled?: boolean;
}

export interface ReplyLayout {
  readonly messages: readonly WebuiClientMessage[];
  readonly turns: readonly ReplyTurn[];
  readonly liveByTurnId: ReadonlyMap<string, ReplyTurnLive>;
  readonly turnLive: boolean;
  readonly showThinking: boolean;
  readonly showAfterQuery: boolean;
  readonly showEmptyState: boolean;
}

const mergeCache = new WeakMap<ReplyObservedRecord, {
  readonly previous: WebuiClientMessage | undefined;
  readonly merged: WebuiClientMessage;
}>();

function mergeRecord(
  record: ReplyObservedRecord,
  previous: WebuiClientMessage | undefined,
): WebuiClientMessage {
  const cached = mergeCache.get(record);
  if (cached && cached.previous === previous) return cached.merged;
  const merged: WebuiClientMessage = {
    ...(previous ?? { msgId: record.id }),
    msgId: record.id,
    ...(record.sourceMessageId ? { sourceMessageId: record.sourceMessageId } : {}),
    ...(record.role || previous?.role ? { role: record.role ?? previous?.role } : {}),
    ...(record.answer || previous?.msgContent !== undefined
      ? { msgContent: record.answer || previous?.msgContent }
      : {}),
    ...(record.thinking || previous?.thinkingContent !== undefined
      ? { thinkingContent: record.thinking || previous?.thinkingContent }
      : {}),
    ...(record.timestamp !== undefined || previous?.timestamp !== undefined
      ? { timestamp: record.timestamp ?? previous?.timestamp }
      : {}),
    ...(record.toolCalls || previous?.toolCalls
      ? { toolCalls: record.toolCalls ?? previous?.toolCalls }
      : {}),
    ...(record.parts || previous?.parts ? { parts: record.parts ?? previous?.parts } : {}),
    ...(record.usage || previous?.usage ? { usage: record.usage ?? previous?.usage } : {}),
    ...(record.isGoal || previous?.kind === "goal" || previous?.source === "thread-goal"
      ? { kind: "goal" }
      : {}),
  };
  mergeCache.set(record, { previous, merged });
  return merged;
}

const queueCache = new WeakMap<WebuiQueueSend, WebuiClientMessage>();

function queueMessage(entry: WebuiQueueSend): WebuiClientMessage {
  let message = queueCache.get(entry);
  if (!message) {
    message = {
      msgId: `queue-intent:${entry.itemId}`,
      role: "user",
      msgContent: entry.content,
      actions: { fork: false, rewind: false, edit: false },
    };
    queueCache.set(entry, message);
  }
  return message;
}

/** History supplies the persisted timeline; observed records update it in place. */
function mergeObservedMessages(
  page: WebuiClientMessagePage,
  records: readonly ReplyObservedRecord[],
  retainedMessages: readonly ReplyObservedRecord[] | undefined,
  messageSource: "stream" | "history" | undefined,
): readonly WebuiClientMessage[] {
  const messages = (page.messages ?? []).filter(
    (message): message is WebuiClientMessage =>
      message !== null && typeof message === "object" && typeof message.msgId === "string",
  );
  const persistedGoalEntries = messages.filter(
    (message) => message.role === "user" &&
      (message.kind === "goal" || message.source === "thread-goal"),
  );
  const indexById = new Map(messages.map((message, index) => [message.msgId, index]));
  const refreshIndexes = (from: number) => {
    for (let index = from; index < messages.length; index += 1)
      indexById.set(messages[index]!.msgId, index);
  };
  const retainedById = new Map((retainedMessages ?? []).map((record) => [record.id, record]));
  const sourceRecords = messageSource === "history"
    ? records.map((record) => retainedById.get(record.id) ?? record)
    : records;
  const sourceIds = new Set(sourceRecords.map((record) => record.id));
  // Retained observed content stays visible until durable history covers it,
  // even after the live records reset for the next turn.
  const source = [
    ...(retainedMessages ?? []).filter((record) => !sourceIds.has(record.id)),
    ...sourceRecords,
  ];
  for (let recordIndex = 0; recordIndex < source.length; recordIndex += 1) {
    const record = source[recordIndex]!;
    if (record.isGoal && record.id.startsWith("thread-goal-")) {
      const hasGoalEntry = persistedGoalEntries.some((message) => message.msgContent === record.answer) ||
        source.some((other) => other.id !== record.id && other.role === "user" &&
          other.isGoal && other.answer === record.answer);
      if (hasGoalEntry) continue;
    }
    const index = indexById.get(record.id);
    const next = mergeRecord(record, index === undefined ? undefined : messages[index]);
    if (index === undefined) {
      let insertAt: number | undefined;
      for (let nextRecord = recordIndex + 1; nextRecord < source.length; nextRecord += 1) {
        const nextIndex = indexById.get(source[nextRecord]!.id);
        if (nextIndex !== undefined) { insertAt = nextIndex; break; }
      }
      if (insertAt === undefined) {
        for (let previousRecord = recordIndex - 1; previousRecord >= 0; previousRecord -= 1) {
          const previousIndex = indexById.get(source[previousRecord]!.id);
          if (previousIndex !== undefined) { insertAt = previousIndex + 1; break; }
        }
      }
      const insertionIndex = insertAt ?? messages.length;
      messages.splice(insertionIndex, 0, next);
      refreshIndexes(insertionIndex);
    } else {
      messages[index] = next;
    }
  }
  return messages;
}

function recordPtcParts(record: ReplyObservedRecord): readonly WebuiPtcToolPart[] {
  if (Array.isArray(record.parts) && record.parts.length > 0) {
    return record.parts.flatMap((raw, index) => {
      if (raw.type !== "tool_call") return [];
      const tool = (raw.tool_call ?? raw.toolCall) as Record<string, unknown> | undefined;
      if (!tool) return [];
      return [{ id: typeof raw.id === "string" ? raw.id : `part-${index}`, type: "tool_call" as const, toolCall: tool }];
    });
  }
  return (record.toolCalls ?? []).flatMap((call, index) => [
    { id: typeof call.id === "string" ? call.id : `tool-${index}`, type: "tool_call" as const, toolCall: call },
  ]);
}

/** Project the whole transcript layout for one session snapshot. */
export function projectReplyLayout(input: ReplyLayoutInput): ReplyLayout {
  const turnLive = input.phase === "streaming" || input.phase === "waiting" || input.phase === "reconnecting";
  const observed = mergeObservedMessages(
    input.visiblePage,
    input.records,
    input.retainedMessages,
    input.messageSource,
  );
  const queueSends = input.queueSends ?? [];
  const byItemId = new Map(queueSends.map((entry) => [entry.itemId, entry]));
  const observedSources = new Set(queueSends.length
    ? observed.filter((message) => message.role === "user").map((message) => message.sourceMessageId)
    : []);
  const pending = queueSends.filter((entry) =>
    entry.phase !== "confirmed" && !observedSources.has(entry.itemId));
  const pendingByMessageId = new Map(pending.map((entry) => [queueMessage(entry).msgId, entry]));
  const messages = pending.length ? [...observed, ...pending.map(queueMessage)] : observed;
  const built = buildReplyTurns({
    messages,
    queryCollapseViews: input.visiblePage.queryCollapseViews ?? [],
    sessionId: input.sessionId,
    mutationsBlocked: turnLive,
  });
  const turns = built.map((turn) => {
    if (turn.role !== "user") return turn;
    const entry = pendingByMessageId.get(turn.messageId) ?? byItemId.get(turn.messageId.replace(/^queue-intent:/, ""));
    return entry ? { ...turn, queueSend: entry } : turn;
  }) as readonly ReplyTurn[];

  const recordById = new Map(input.records.map((record) => [record.id, record]));
  const liveByTurnId = new Map<string, ReplyTurnLive>();
  const liveTurnIds: string[] = [];
  for (const turn of built) {
    if (turn.role !== "assistant") continue;
    const own = turn.messageIds.flatMap((id) => {
      const record = recordById.get(id);
      return record ? [record] : [];
    });
    if (own.length === 0) continue;
    liveTurnIds.push(turn.id);
    const live: {
      streaming: boolean;
      processingStartedAtMs?: number;
      ptcProgramRunning?: boolean;
      interrupted?: boolean;
      revealFinalized?: boolean;
    } = {
      streaming: turnLive && input.phase === "streaming",
      ...(input.revealSettled ? { revealFinalized: true } : {}),
      ...(input.processingStartedAtMs !== undefined ? { processingStartedAtMs: input.processingStartedAtMs } : {}),
      ...(turnLive && own.some((record) => hasHiddenRunningPtcProgram(recordPtcParts(record)))
        ? { ptcProgramRunning: true }
        : {}),
      ...(!turnLive && (
        (input.phase === "done" && input.status === "aborted") ||
        input.phase === "error" || input.phase === "refused"
      ) ? { interrupted: true } : {}),
    };
    liveByTurnId.set(turn.id, live);
  }
  const trailingLiveTurnId = liveTurnIds.length > 0 ? liveTurnIds[liveTurnIds.length - 1] : undefined;
  const lastTurn = turns[turns.length - 1];
  const liveActivityTurnId = pending.length === 0 && trailingLiveTurnId &&
    lastTurn?.role === "assistant" && lastTurn.id === trailingLiveTurnId &&
    liveByTurnId.has(trailingLiveTurnId) ? trailingLiveTurnId : undefined;
  if (liveActivityTurnId !== undefined) {
    const active = liveByTurnId.get(liveActivityTurnId)!;
    liveByTurnId.set(liveActivityTurnId, {
      ...active,
      streaming: input.phase === "streaming",
    });
  } else {
    for (const id of liveTurnIds) {
      const live = liveByTurnId.get(id)!;
      if (live.streaming) liveByTurnId.set(id, { ...live, streaming: false });
    }
  }
  const hasLiveActivityRow = turns.some((turn) => {
    const live = liveByTurnId.get(turn.id);
    if (!live || turn.role !== "assistant") return false;
    return (live.streaming && Boolean(turn.thinking?.trim())) || live.ptcProgramRunning === true;
  });
  const liveAssistant = input.records.filter((record) => record.role !== "user");
  const showThinking = turnLive && (input.phase === "streaming" || input.phase === "waiting") &&
    !hasLiveActivityRow &&
    (liveAssistant.length === 0 ||
      !liveAssistant.some((record) => record.thinking.trim()) ||
      (trailingLiveTurnId !== undefined && liveActivityTurnId === undefined));
  const showAfterQuery = showThinking && liveAssistant.length === 0 &&
    input.phase === "waiting" &&
    input.records.some((record) => record.role === "user");
  return {
    messages,
    turns,
    liveByTurnId,
    turnLive,
    showThinking,
    showAfterQuery,
    showEmptyState: !turnLive && !input.error && !input.loading && turns.length === 0,
  };
}
