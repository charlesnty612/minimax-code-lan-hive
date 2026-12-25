// Pure reply-turn layout: group ordered reply items into one row per turn and
// build the immutable ReplyTurn the static renderer consumes.

import { readUsageNumber } from "../../transcript/contracts/message-stream.js";
import type { WebuiClientMessage, WebuiQueryCollapseView } from "../../transcript/contracts/message-view.js";
import type {
  ReplyAssistantTurn,
  ReplyProcessPart,
  ReplyProcessSegment,
  ReplyQuestionnaireRecord,
  ReplyTurn,
} from "../contracts/reply-model.js";
import type {
  ReplyDeliveredAsset,
  ReplyMessageActionCapabilities,
  ReplyTranscriptItem,
} from "./reply-items.js";
import {
  applyReplySubagentExecutionStatus,
  describeReplyRuntimeWarning,
  projectReplyMessage,
} from "./message-blocks.js";

export type ReplyProcessPartWithIdentity = ReplyProcessPart & { readonly partId?: string };
export type ReplyProcessSegmentProjection = Omit<ReplyProcessSegment, "parts"> & {
  readonly parts?: readonly ReplyProcessPartWithIdentity[];
};

export interface ReplyQueryDuration {
  readonly queryKey: string;
  readonly durationMs: number;
  readonly forceExpanded?: boolean;
}

export interface ReplyTranscriptGroup {
  readonly messageId: string;
  readonly turnId?: string;
  readonly sourceMessageId?: string;
  readonly items: ReplyTranscriptItem[];
  readonly totalRequestDurationMs?: number;
  readonly totalOutputTokens?: number;
  readonly forceExpanded?: boolean;
  readonly wallClockDurationMs?: number;
}

/** Map persisted query timing to the messages that belong to that query. */
export function projectReplyQueryDurations(
  messages: readonly Pick<WebuiClientMessage, "msgId" | "queryKey">[],
  views: readonly WebuiQueryCollapseView[] = [],
): ReadonlyMap<string, ReplyQueryDuration> {
  const durationByQuery = new Map<string, ReplyQueryDuration>();
  for (const view of views) {
    const { processingStartedAtMs: start, processingFinishedAtMs: end } = view;
    if (
      typeof view.queryKey === "string" && view.queryKey.length > 0 &&
      typeof start === "number" && Number.isFinite(start) &&
      typeof end === "number" && Number.isFinite(end) && end >= start
    ) {
      durationByQuery.set(view.queryKey, {
        queryKey: view.queryKey,
        durationMs: end - start,
        ...(view.forceExpanded === true ? { forceExpanded: true } : {}),
      });
    }
  }
  const out = new Map<string, ReplyQueryDuration>();
  for (const message of messages) {
    if (!message.queryKey) continue;
    const queryDuration = durationByQuery.get(message.queryKey);
    if (queryDuration) out.set(message.msgId, queryDuration);
  }
  return out;
}

function hasReplyNonTextActivity(segments: readonly ReplyProcessSegment[]): boolean {
  return segments.some((segment) => segment.parts?.some((part) => part.type !== "text"));
}

/** Preserve the per-message activity segments the reply rows render. */
export function projectReplyProcessSegments(
  items: readonly ReplyTranscriptItem[],
): readonly ReplyProcessSegmentProjection[] {
  const segments: ReplyProcessSegmentProjection[] = [];
  const byMessageId = new Map<string, ReplyProcessSegmentProjection>();
  for (const item of items) {
    if (item.kind === "user" || item.kind === "questionnaire_response") continue;
    const current = byMessageId.get(item.messageId) ?? { messageId: item.messageId };
    const partId = item.partId ? { partId: item.partId } : {};
    let parts: readonly ReplyProcessPartWithIdentity[];
    if (item.kind === "thinking") {
      parts = [{ type: "thinking", text: item.text, ...(item.durationMs !== undefined ? { durationMs: item.durationMs } : {}), ...partId }];
    } else if (item.kind === "tool") {
      parts = item.tools.map((tool) => ({ type: "tool", tool, ...partId }));
    } else if (item.kind === "assistant") {
      parts = [{ type: "text", text: item.text, ...partId }];
    } else {
      if (item.activityType === "delegation") parts = [{ type: "delegation", message: item.detail ?? {}, ...partId }];
      else if (item.activityType === "agent_joined") parts = [{ type: "agent_joined", agent: item.detail ?? {}, ...partId }];
      else if (item.activityType === "asset_list") {
        parts = [{
          type: "asset_list",
          assets: Array.isArray(item.detail?.assets)
            ? item.detail.assets.flatMap((asset) => asset && typeof asset === "object" && !Array.isArray(asset) ? [asset as unknown as ReplyDeliveredAsset] : [])
            : [],
          ...partId,
        }];
      } else if (item.activityType === "cognitive") parts = [{ type: "cognitive", text: item.text ?? "", ...partId }];
      else if (item.activityType === "compaction") parts = [{ type: "compaction", text: item.text ?? "", ...partId }];
      else if (item.activityType === "runtime_warning" && item.warning) {
        const labels = describeReplyRuntimeWarning(item.warning);
        parts = [{ type: "runtime_warning", title: labels.title, ...(labels.meta ? { meta: labels.meta } : {}), text: labels.body, ...partId }];
      } else parts = [];
    }
    const next: ReplyProcessSegmentProjection = item.kind === "thinking"
      ? {
          ...current,
          thinking: item.text,
          ...(item.durationMs !== undefined ? { thinkingDurationMs: item.durationMs } : {}),
        }
      : item.kind === "tool"
        ? { ...current, tools: [...(current.tools ?? []), ...item.tools] }
        : current;
    const withParts = { ...next, parts: [...(current.parts ?? []), ...parts] };
    if (!byMessageId.has(item.messageId)) segments.push(withParts);
    else {
      const index = segments.findIndex((segment) => segment.messageId === item.messageId);
      if (index >= 0) segments[index] = withParts;
    }
    byMessageId.set(item.messageId, withParts);
  }
  return hasReplyNonTextActivity(segments) ? segments : [];
}

/** Group reply items into renderer rows: one row per user line or assistant turn. */
export function groupReplyTranscriptItems(
  items: readonly ReplyTranscriptItem[],
  queryDurationByMessageId: ReadonlyMap<string, ReplyQueryDuration> = new Map(),
): readonly ReplyTranscriptGroup[] {
  type Group = {
    messageId: string;
    turnId?: string;
    sourceMessageId?: string;
    items: ReplyTranscriptItem[];
    totalRequestDurationMs?: number;
    totalOutputTokens?: number;
    forceExpanded?: boolean;
    assistantMaxTimestamp?: number;
    queryDurations?: Map<string, ReplyQueryDuration>;
  };
  const userStartByTurn = new Map<string, number>();
  const turnKeyFor = (item: ReplyTranscriptItem): string => item.turnId ?? item.messageId;
  for (const item of items) {
    if (item.kind === "user" && typeof item.timestamp === "number" && Number.isFinite(item.timestamp)) {
      const key = turnKeyFor(item);
      const current = userStartByTurn.get(key);
      if (current === undefined || item.timestamp < current) userStartByTurn.set(key, item.timestamp);
    }
  }
  const countedMessages = new Set<string>();
  const out: Group[] = [];
  const addUsage = (group: Group, item: ReplyTranscriptItem): void => {
    if (item.kind === "user" || item.kind === "questionnaire_response" || item.kind === "activity") return;
    if (typeof item.timestamp === "number" && Number.isFinite(item.timestamp)) {
      group.assistantMaxTimestamp = Math.max(group.assistantMaxTimestamp ?? Number.NEGATIVE_INFINITY, item.timestamp);
    }
    if (countedMessages.has(item.messageId)) return;
    countedMessages.add(item.messageId);
    const queryDuration = queryDurationByMessageId.get(item.messageId);
    if (queryDuration) {
      group.queryDurations ??= new Map();
      group.queryDurations.set(queryDuration.queryKey, queryDuration);
      if (queryDuration.forceExpanded) group.forceExpanded = true;
    }
    const tokens = readUsageNumber(item.usage, "outputTokens", "output_tokens");
    if (typeof tokens === "number") group.totalOutputTokens = (group.totalOutputTokens ?? 0) + tokens;
    const duration = readUsageNumber(item.usage, "requestDurationMs", "request_duration_ms");
    if (typeof duration === "number") group.totalRequestDurationMs = (group.totalRequestDurationMs ?? 0) + duration;
  };
  for (const item of items) {
    const last = out[out.length - 1];
    const lastIsUser = last?.items[0]?.kind === "user";
    const joinsOpenBlock = last && ((!lastIsUser && item.kind !== "user") || last.messageId === item.messageId);
    if (joinsOpenBlock && last) {
      last.items.push(item);
      if (!last.turnId && item.turnId) last.turnId = item.turnId;
      if (!last.sourceMessageId && item.sourceMessageId) last.sourceMessageId = item.sourceMessageId;
      addUsage(last, item);
    } else {
      const group: Group = {
        messageId: item.messageId,
        ...(item.turnId ? { turnId: item.turnId } : {}),
        ...(item.sourceMessageId ? { sourceMessageId: item.sourceMessageId } : {}),
        items: [item],
      };
      countedMessages.clear();
      addUsage(group, item);
      out.push(group);
    }
  }
  return out.map((group) => {
    const { assistantMaxTimestamp, queryDurations, ...rest } = group;
    if (queryDurations?.size) {
      const views = [...queryDurations.values()];
      rest.totalRequestDurationMs = views.reduce((sum, view) => sum + view.durationMs, 0);
      if (views.some((view) => view.forceExpanded)) rest.forceExpanded = true;
    }
    const userStart = userStartByTurn.get(group.turnId ?? group.messageId);
    if (typeof userStart === "number" && typeof assistantMaxTimestamp === "number" && assistantMaxTimestamp > userStart) {
      const wallClockDurationMs = assistantMaxTimestamp - userStart;
      if (wallClockDurationMs >= 1000) return { ...rest, wallClockDurationMs };
    }
    return rest;
  });
}

export interface BuildReplyTurnsInput {
  readonly messages: readonly WebuiClientMessage[];
  readonly queryCollapseViews?: readonly WebuiQueryCollapseView[];
  readonly sessionId?: string;
  /** While a turn is live, historical user actions that mutate are withheld. */
  readonly mutationsBlocked?: boolean;
  readonly streamingRecords?: ReadonlyMap<string, unknown>;
}

// Stable turn identity for settled history: a group whose first item and
// summary fields did not change keeps the previous immutable ReplyTurn, so
// memoized rows skip re-rendering while another turn streams.
const replyTurnCache = new WeakMap<ReplyTranscriptItem, {
  readonly sessionId?: string;
  readonly mutationsBlocked: boolean;
  readonly messageId: string;
  readonly turnId?: string;
  readonly sourceMessageId?: string;
  readonly totalRequestDurationMs?: number;
  readonly totalOutputTokens?: number;
  readonly wallClockDurationMs?: number;
  readonly forceExpanded?: boolean;
  readonly items: readonly ReplyTranscriptItem[];
  readonly result: ReplyTurn;
}>();

/** Build the immutable static reply turns for one ordered message list. */
export function buildReplyTurns(input: BuildReplyTurnsInput): readonly ReplyTurn[] {
  const queryDurations = projectReplyQueryDurations(input.messages, input.queryCollapseViews ?? []);
  const executionMessages = applyReplySubagentExecutionStatus(input.messages);
  const items = executionMessages.flatMap((message) =>
    projectReplyMessage(message, message.role !== "user" && input.streamingRecords?.has(message.msgId) === true));
  const groups = groupReplyTranscriptItems(items, queryDurations);
  const mutationsBlocked = input.mutationsBlocked === true;
  return groups.map((group) => {
    const firstItem = group.items[0];
    const cached = firstItem ? replyTurnCache.get(firstItem) : undefined;
    if (
      cached && firstItem &&
      cached.sessionId === input.sessionId &&
      cached.mutationsBlocked === mutationsBlocked &&
      cached.messageId === group.messageId &&
      cached.turnId === group.turnId &&
      cached.sourceMessageId === group.sourceMessageId &&
      cached.totalRequestDurationMs === group.totalRequestDurationMs &&
      cached.totalOutputTokens === group.totalOutputTokens &&
      cached.wallClockDurationMs === group.wallClockDurationMs &&
      cached.forceExpanded === group.forceExpanded &&
      cached.items.length === group.items.length &&
      cached.items.every((item, index) => item === group.items[index])
    ) {
      return cached.result;
    }
    const questionnaireItem = group.items.find(
      (item): item is Extract<ReplyTranscriptItem, { kind: "questionnaire_response" }> => item.kind === "questionnaire_response",
    );
    const questionnaire: ReplyQuestionnaireRecord | undefined = questionnaireItem
      ? {
          messageId: group.messageId,
          summary: questionnaireItem.summary,
          ...(questionnaireItem.timestamp !== undefined ? { timestamp: questionnaireItem.timestamp } : {}),
        }
      : undefined;
    const messageIds = [...new Set(group.items.map((item) => item.messageId))];
    const timestamp = group.items.find((item) => typeof item.timestamp === "number")?.timestamp;
    const base = {
      id: group.messageId,
      messageId: group.messageId,
      ...(group.sourceMessageId ? { sourceMessageId: group.sourceMessageId } : {}),
      ...(input.sessionId ? { sessionId: input.sessionId } : {}),
      ...(group.turnId ? { turnId: group.turnId } : {}),
      ...(timestamp !== undefined ? { timestamp } : {}),
      messageIds,
      ...(questionnaire ? { questionnaire } : {}),
    };
    let turn: ReplyTurn;
    const user = group.items.find((item): item is Extract<ReplyTranscriptItem, { kind: "user" }> => item.kind === "user");
    if (user) {
      const actions = user.actions
        ? mutationsBlocked
          ? { ...user.actions, rewind: false, edit: false }
          : user.actions
        : undefined;
      turn = {
        ...base,
        role: "user",
        userText: user.text,
        ...(user.timestamp !== undefined ? { timestamp: user.timestamp } : {}),
        ...(user.isGoal ? { isGoal: true } : {}),
        ...(actions ? { actions } : {}),
      };
    } else if (questionnaire) {
      turn = { ...base, role: "questionnaire", questionnaire };
    } else {
      const thoughts = group.items.filter((item): item is Extract<ReplyTranscriptItem, { kind: "thinking" }> => item.kind === "thinking");
      const answers = group.items.filter((item): item is Extract<ReplyTranscriptItem, { kind: "assistant" }> => item.kind === "assistant");
      const tools = group.items.flatMap((item) => item.kind === "tool" ? item.tools : []);
      const actionItem = group.items.find((item) => "actions" in item && item.actions !== undefined);
      const actions: ReplyMessageActionCapabilities | undefined = actionItem && "actions" in actionItem ? actionItem.actions : undefined;
      const diffItem = [...group.items].reverse().find((item) => "diff" in item && item.diff !== undefined);
      const initialDiff = diffItem && "diff" in diffItem ? diffItem.diff : undefined;
      const assistantTurn: ReplyAssistantTurn = {
        ...base,
        role: "assistant",
        ...(thoughts.length ? { thinking: thoughts.map((item) => item.text).join("\n\n") } : {}),
        ...(thoughts[0]?.durationMs !== undefined ? { thinkingDurationMs: thoughts[0].durationMs } : {}),
        ...(tools.length ? { tools } : {}),
        answers: answers.map((item, index) => ({ kind: "answer", id: `${group.messageId}-answer-${index}`, text: item.text })),
        processSegments: projectReplyProcessSegments(group.items),
        ...(group.totalRequestDurationMs !== undefined ? { totalRequestDurationMs: group.totalRequestDurationMs } : {}),
        ...(group.totalOutputTokens !== undefined ? { totalOutputTokens: group.totalOutputTokens } : {}),
        ...(group.wallClockDurationMs !== undefined ? { wallClockDurationMs: group.wallClockDurationMs } : {}),
        ...(group.forceExpanded ? { processForceExpanded: true } : {}),
        ...(actions ? { actions } : {}),
        ...(initialDiff ? { initialDiff } : {}),
        ...(answers[0]?.attachments ? { attachments: answers[0].attachments } : {}),
      };
      turn = assistantTurn;
    }
    if (firstItem) {
      replyTurnCache.set(firstItem, {
        sessionId: input.sessionId,
        mutationsBlocked,
        messageId: group.messageId,
        turnId: group.turnId,
        sourceMessageId: group.sourceMessageId,
        totalRequestDurationMs: group.totalRequestDurationMs,
        totalOutputTokens: group.totalOutputTokens,
        wallClockDurationMs: group.wallClockDurationMs,
        forceExpanded: group.forceExpanded,
        items: group.items,
        result: turn,
      });
    }
    return turn;
  });
}
