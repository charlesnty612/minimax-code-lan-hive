// Reply message block projection into the ordered `parts[]` of one reply.

import {
  booleanValue,
  numberValue,
  recordValue,
  stringAmongKeys,
} from "../../../contracts/value-readers.js";
import { markdownAssetSegments } from "../../markdown/projection/incremental-window.public.js";
import { basenamePath } from "../../../projection/common/paths.js";
import { flattenPtcParts, ptcToolCallId } from "./ptc-blocks.js";
import {
  attachSubagentExecutionsToTool,
  parseSubagentExecutionFact,
  type WebuiSubagentExecutionFact,
} from "./tool-blocks.js";
import type {
  ReplyQuestionnaireResponseAnswer,
  ReplyQuestionnaireResponseSummary,
  ReplyRuntimeWarningLabels,
  ReplyRuntimeWarningView,
} from "../contracts/reply-view.js";
import type {
  ReplyDeliveredAsset,
  ReplyMessageForParts,
  ReplyMessagePart,
  ReplyTranscriptItem,
} from "./reply-items.js";
import type { WebuiClientMessage, WebuiMessageAttachment } from "../../transcript/contracts/message-view.js";
import type { WebuiFileDiffInfoView, WebuiTurnDiffView } from "../../../../shared/contracts/session.js";
import { normalizeWebuiClientMessage, readMessageUsage } from "../../transcript/contracts/message-stream.js";

/**
 * The file's call sites pass the candidate keys as rest arguments; the rule
 * itself is `stringAmongKeys`, shared with the other projection files.
 */
function stringValue(
  value: Record<string, unknown> | undefined,
  ...keys: string[]
): string | undefined {
  return stringAmongKeys(value, keys);
}

function parseCommunicationInfos(value: unknown): readonly Record<string, unknown>[] {
  if (typeof value === "string") {
    try {
      return parseCommunicationInfos(JSON.parse(value));
    } catch {
      return [];
    }
  }
  if (Array.isArray(value))
    return value.flatMap((item) => parseCommunicationInfos(item));
  const item = recordValue(value);
  if (!item) return [];
  const nested = item.events ?? item.infos ?? item.communicationInfos;
  if (nested !== undefined) return parseCommunicationInfos(nested);
  return [item];
}

function eventType(info: Record<string, unknown>): string | undefined {
  const generic = recordValue(info.generic);
  return stringValue(info, "eventType", "event_type", "type") ??
    stringValue(generic, "eventType", "event_type", "type");
}

function eventData(info: Record<string, unknown>): Record<string, unknown> | undefined {
  return recordValue(info.data) ?? recordValue(recordValue(info.generic)?.data) ?? info;
}

function projectReplySyntheticParts(
  message: ReplyMessageForParts,
): ReplyMessagePart[] {
  const parts: ReplyMessagePart[] = [];
  for (const [infoIndex, info] of parseCommunicationInfos(message.communicationInfosJson).entries()) {
    const type = eventType(info);
    const data = eventData(info);
    if (type === "session.spawned") {
      const agent: Record<string, unknown> = {
        ...(stringValue(data, "agentName", "agent_name")
          ? { agentName: stringValue(data, "agentName", "agent_name") }
          : {}),
        ...(stringValue(data, "sessionId", "session_id")
          ? { sessionId: stringValue(data, "sessionId", "session_id") }
          : {}),
        ...(stringValue(data, "parentSessionId", "parent_session_id")
          ? { parentSessionId: stringValue(data, "parentSessionId", "parent_session_id") }
          : {}),
        ...(stringValue(data, "title") ? { title: stringValue(data, "title") } : {}),
      };
      parts.push({
        id: `agent-joined-${message.msgId}`,
        partId: `${message.msgId}-comm-${infoIndex}`,
        type: "agent_joined",
        agent,
      });
    } else if (type === "communication.message" || type === "delegation.message") {
      parts.push({
        id: `delegation-${message.msgId}`,
        partId: `${message.msgId}-comm-${infoIndex}`,
        type: "delegation",
        message: data ?? {},
      });
    } else if (type === "questionnaire.response" || type === "questionnaire_response") {
      const requestId =
        stringValue(data, "requestId", "request_id", "id") ??
        `${message.msgId}-${infoIndex}`;
      const schemaVersion =
        stringValue(data, "schemaVersion", "schema_version");
      const submittedAt = stringValue(data, "submittedAt", "submitted_at");
      const mode = stringValue(data, "mode");
      const source =
        stringValue(data, "responseSource", "source") ?? stringValue(data, "source");
      const featureKey = stringValue(data, "featureKey", "feature_key");
      const rawAnswers =
        (Array.isArray(data?.answers)
          ? data?.answers
          : Array.isArray(data?.selections)
            ? data?.selections
            : []) ?? [];
      const labels: string[] = [];
      for (const entry of rawAnswers as readonly unknown[]) {
        if (typeof entry === "string" && entry.trim()) {
          labels.push(entry);
          continue;
        }
        const item = recordValue(entry);
        if (!item) continue;
        const label =
          stringValue(item, "label", "value", "text", "optionLabel") ?? "";
        if (label) labels.push(label);
      }
      const question =
        stringValue(data, "question", "title", "prompt") ?? "Questionnaire";
      const pairs: ReplyQuestionnaireResponseAnswer[] = labels.length > 0
        ? [{ question, labels }]
        : [{ question: "Questionnaire", labels: ["(未选择)"] }];
      parts.push({
        id: `questionnaire-response-${message.msgId}-${infoIndex}`,
        partId: `${message.msgId}-comm-${infoIndex}`,
        type: "questionnaire_response",
        summary: {
          requestId,
          ...(schemaVersion ? { schemaVersion } : {}),
          ...(submittedAt ? { submittedAt } : {}),
          ...(mode ? { mode } : {}),
          ...(source ? { source } : {}),
          ...(featureKey ? { featureKey } : {}),
          answers: pairs,
        },
      });
    }
  }
  return parts;
}

const HIDDEN_SYSTEM_EVENT_TYPES: ReadonlySet<string> = new Set([
  "subagent.execution",
  "subagent.execution.recovery",
  "todo_updated",
  "session.spawned",
  "session.status_updated",
  "session.finish",
  "session.error",
  "session.abort",
  "session.aborted",
  "session_status",
  "session.status",
]);

function replyMessageType(message: ReplyMessageForParts): number | undefined {
  const direct =
    message.msgType ?? (message as unknown as Record<string, unknown>).msg_type;
  return typeof direct === "number" && Number.isFinite(direct) ? direct : undefined;
}

interface ReplyEventEnvelope {
  readonly eventType: string;
  readonly payload: Record<string, unknown>;
}

const replyEnvelopeCache = new WeakMap<
  ReplyMessageForParts,
  { readonly content: string; readonly envelope: ReplyEventEnvelope | undefined }
>();
const replyEnvelopeContentCache = new Map<string, ReplyEventEnvelope | undefined>();

/** The one JSON parse of a serialized system-event envelope for one message. */
function parseReplyEventEnvelope(
  message: ReplyMessageForParts,
): ReplyEventEnvelope | undefined {
  const content = message.msgContent?.trimStart() ?? "";
  const cached = replyEnvelopeCache.get(message);
  if (cached && cached.content === content) return cached.envelope;
  if (replyEnvelopeContentCache.has(content)) {
    const envelope = replyEnvelopeContentCache.get(content);
    replyEnvelopeCache.set(message, { content, envelope });
    return envelope;
  }
  let envelope: ReplyEventEnvelope | undefined;
  if (content.startsWith("{")) {
    try {
      const payload = recordValue(JSON.parse(content));
      const eventType = stringValue(payload, "eventType", "event_type");
      if (payload && eventType) envelope = { eventType, payload };
    } catch {
      // Ordinary text that starts with a brace is left as text.
    }
  }
  if (replyEnvelopeContentCache.size >= 64) {
    const oldest = replyEnvelopeContentCache.keys().next().value;
    if (oldest !== undefined) replyEnvelopeContentCache.delete(oldest);
  }
  replyEnvelopeContentCache.set(content, envelope);
  replyEnvelopeCache.set(message, { content, envelope });
  return envelope;
}

export interface ReplySystemEventClassification {
  readonly eventType: string;
  readonly payload: Record<string, unknown>;
  readonly typed: boolean;
  readonly hidden: boolean;
  readonly warning?: ReplyRuntimeWarningView;
}

/** Classify typed system events before ordinary text. Only an explicit
 *  `msgType: 3`, a system role, or the trusted `subagent-lifecycle` source
 *  makes a subagent event actionable; user/assistant JSON with the same
 *  payload stays ordinary text. Legacy runtime.warning and todo_updated
 *  envelopes without a marker keep their existing projection. */
export function classifyReplySystemEventMessage(
  message: ReplyMessageForParts,
): ReplySystemEventClassification | undefined {
  const envelope = parseReplyEventEnvelope(message);
  if (!envelope) return undefined;
  const msgType = replyMessageType(message);
  if (msgType !== undefined && msgType !== 3) return undefined;
  const typed =
    msgType === 3 ||
    message.role === "system" ||
    message.role === "unknown" ||
    message.source === "subagent-lifecycle";
  const legacy = envelope.eventType === "runtime.warning" || envelope.eventType === "todo_updated";
  if (!typed && !legacy) return undefined;
  if (envelope.eventType === "todo_updated") {
    return { ...envelope, typed, hidden: true };
  }
  if (envelope.eventType === "runtime.warning") {
    const warning = runtimeWarningViewFromPayload(envelope.payload);
    return { ...envelope, typed, hidden: false, ...(warning ? { warning } : {}) };
  }
  return {
    ...envelope,
    typed,
    hidden: HIDDEN_SYSTEM_EVENT_TYPES.has(envelope.eventType) || typed,
  };
}

/** Public `subagent.execution` facts in page order. Recovery markers are
 *  internal child-session state and never become public facts. */
export function collectSubagentExecutionFacts(
  messages: readonly WebuiClientMessage[],
): readonly WebuiSubagentExecutionFact[] {
  const facts: WebuiSubagentExecutionFact[] = [];
  for (const raw of messages) {
    const message = normalizeWebuiClientMessage(raw);
    const event = classifyReplySystemEventMessage(message);
    if (!event || !event.typed || event.eventType !== "subagent.execution") continue;
    const fact = parseSubagentExecutionFact(event.payload);
    if (!fact) continue;
    facts.push(
      message.timestamp !== undefined
        ? { ...fact, timestamp: message.timestamp }
        : fact,
    );
  }
  return facts;
}

const subagentAnnotatedMessageCache = new WeakMap<
  WebuiClientMessage,
  { readonly signature: string; readonly value: WebuiClientMessage }
>();

function subagentFactsSignature(facts: readonly WebuiSubagentExecutionFact[]): string {
  return facts
    .map((fact) => [
      fact.toolCallId ?? "",
      fact.childSessionId,
      fact.status,
      fact.turnId ?? "",
      fact.agentName ?? "",
    ].join("\u0000"))
    .join("\u0001");
}

/** Merge public lifecycle facts into task tool calls before reply projection.
 *  All messages are indexed first, so a fact arriving before the task row (or
 *  after its result) joins by stable identity in either order. */
export function applyReplySubagentExecutionStatus(
  messages: readonly WebuiClientMessage[],
): readonly WebuiClientMessage[] {
  const facts = collectSubagentExecutionFacts(messages);
  if (facts.length === 0) return messages;
  const signature = subagentFactsSignature(facts);
  return messages.map((message) => {
    const cached = subagentAnnotatedMessageCache.get(message);
    if (cached?.signature === signature) return cached.value;
    let changed = false;
    const annotateTool = (value: unknown): unknown => {
      const tool = recordValue(value);
      if (!tool) return value;
      const annotated = attachSubagentExecutionsToTool(tool, facts);
      if (!annotated) return value;
      changed = true;
      return annotated;
    };
    let toolCalls = message.toolCalls;
    if (Array.isArray(message.toolCalls)) {
      const next = message.toolCalls.map((tool) => annotateTool(tool)) as readonly Record<string, unknown>[];
      if (next.some((tool, index) => tool !== message.toolCalls![index])) toolCalls = next;
    }
    let parts = message.parts;
    if (Array.isArray(message.parts)) {
      let partsChanged = false;
      const next = message.parts.map((part) => {
        const record = recordValue(part);
        if (!record) return part;
        const toolKey = record.tool_call !== undefined
          ? "tool_call"
          : record.toolCall !== undefined
            ? "toolCall"
            : undefined;
        if (!toolKey) return part;
        const before = record[toolKey];
        const after = annotateTool(before);
        if (after === before) return part;
        partsChanged = true;
        return { ...record, [toolKey]: after };
      });
      if (partsChanged) parts = next;
    }
    if (!changed) {
      subagentAnnotatedMessageCache.set(message, { signature, value: message });
      return message;
    }
    const value: WebuiClientMessage = {
      ...message,
      ...(toolCalls ? { toolCalls } : {}),
      ...(parts ? { parts } : {}),
    };
    subagentAnnotatedMessageCache.set(message, { signature, value });
    return value;
  });
}

/**
 * Parse a serialized `runtime.warning` SystemEvent envelope.
 *
 * The runtime persists and fans out these events as an ordinary
 * `MsgType.SystemEvent` whose `msg_content` is the JSON envelope built by
 * `agent-core/src/event-bridge/runtime-warning.ts`. Left alone the transcript
 * renders that whole string as an assistant message — the user reads wire
 * JSON instead of the warning. Parsing here (the wire contract untouched) is
 * what makes the envelope displayable.
 *
 * Detection is deliberately NOT a prefix match: the producer's `JSON.stringify`
 * output is an implementation detail (field order, spacing), and a parser that
 * hard-codes it fails silently the day the producer reformats — the raw JSON
 * would come back with no error anywhere. Any trimmed content that starts with
 * `{` is parsed and the parsed `eventType` is what decides, so a reordered or
 * re-spaced envelope parses identically. `terminalSequence` is deliberately
 * dropped: it carries allowlisted terminal bytes that only a live TUI surface
 * may execute, and a browser must never render or act on them.
 */
function runtimeWarningViewFromPayload(
  parsed: Record<string, unknown>,
): ReplyRuntimeWarningView | undefined {
  if (parsed.eventType !== "runtime.warning") return undefined;
  const body = stringValue(parsed, "message")?.trim();
  if (!body) return undefined;
  const category = stringValue(parsed, "category")?.trim();
  const code = stringValue(parsed, "code")?.trim();
  const pluginName = stringValue(parsed, "pluginName", "plugin_name")?.trim();
  const hookEvent = stringValue(parsed, "hookEvent", "hook_event")?.trim();
  const source = stringValue(parsed, "source")?.trim();
  return {
    message: body,
    ...(category ? { category } : {}),
    ...(code ? { code } : {}),
    ...(pluginName ? { pluginName } : {}),
    ...(hookEvent ? { hookEvent } : {}),
    ...(source ? { source } : {}),
  };
}

export function parseReplyRuntimeWarningEventMessage(
  message: ReplyMessageForParts,
): ReplyRuntimeWarningView | undefined {
  const envelope = parseReplyEventEnvelope(message);
  return envelope?.eventType === "runtime.warning"
    ? runtimeWarningViewFromPayload(envelope.payload)
    : undefined;
}

/**
 * Compose the warning row's human-readable labels.
 *
 * The title names the surface and the producer-owned category; the meta line
 * names where it came from when the producer said (plugin + hook event). The
 * body is the reason verbatim — the one field that is already prose, so it is
 * never reworded, only trimmed.
 */
export function describeReplyRuntimeWarning(
  warning: ReplyRuntimeWarningView,
): ReplyRuntimeWarningLabels {
  const title = warning.category
    ? `运行时告警 · ${warning.category}`
    : "运行时告警";
  const meta = [warning.pluginName, warning.hookEvent]
    .filter((value): value is string => Boolean(value?.trim()))
    .join(" · ");
  return {
    title,
    ...(meta ? { meta } : {}),
    body: warning.message,
  };
}

function decodeXmlAttribute(value: string): string {
  return value.replace(/&quot;/giu, '"').replace(/&apos;/giu, "'").replace(/&lt;/giu, "<").replace(/&gt;/giu, ">").replace(/&amp;/giu, "&");
}

function projectReplyDeliveredAssets(
  content: string,
  messageId: string,
  streaming: boolean,
): { content: string; parts: ReplyMessagePart[] } {
  const parts: ReplyMessagePart[] = [];
  if (!content.includes("<")) return { content, parts };
  let cleaned = "";
  let standaloneIndex = 0;
  for (const segment of markdownAssetSegments(content, streaming)) {
    if (segment.type === "text") {
      cleaned += segment.value;
      continue;
    }
    const assets: ReplyDeliveredAsset[] = [];
    for (const media of segment.value.matchAll(/<media\b([^>]*?)\/?\s*>/giu)) {
      const asset = parseReplyMediaAsset(media[1] ?? "");
      if (asset) assets.push(asset);
    }
    if (assets.length) {
      const id = segment.type === "container"
        ? `delivered-assets-${messageId}-${parts.length}`
        : `delivered-media-${messageId}-${standaloneIndex++}`;
      parts.push({ id, partId: id, type: "asset_list", assets });
    }
  }
  return { content: cleaned, parts };
}

function parseReplyMediaAsset(attributes: string): ReplyDeliveredAsset | undefined {
  const values: Record<string, string> = {};
  for (const attribute of attributes.matchAll(/([\w-]+)\s*=\s*(["'])(.*?)\2/gu)) {
    if (attribute[1] && attribute[3] !== undefined) values[attribute[1].toLowerCase()] = decodeXmlAttribute(attribute[3]);
  }
  let src = values.src?.trim();
  // A filepath payload nested in src is unwrapped before projecting it.
  const filepath = src?.match(/^<filepath\b([^>]*)>([\s\S]*?)<\/filepath>$/iu);
  if (filepath) {
    const pathAttribute = filepath[1]?.match(/\b(?:data-path|path)\s*=\s*(["'])(.*?)\1/iu)?.[2];
    src = decodeXmlAttribute(pathAttribute ?? filepath[2] ?? "").trim();
  }
  if (!src) return undefined;
  const name = values.name?.trim() || values.caption?.trim() || basenamePath(src);
  return {
    src,
    name,
    ...(values.type ? { mediaType: values.type } : {}),
    ...(values.caption ? { caption: values.caption } : {}),
    ...(values.deleted === "true" ? { deleted: true } : {}),
  };
}

const INTERNAL_MESSAGE_BLOCK = /<(agent-message|agent-context|system-reminder|peer-memory-path|engine-message|inbound-context|archon_internal_context|locale-context|runtime-data-context|permission-ask|permission-response|questionnaire-ask)\b[^>]*>[\s\S]*?<\/\1\s*>/giu;

function stripReplyInternalMessageBlocks(content: string): string {
  return content
    .replace(INTERNAL_MESSAGE_BLOCK, "")
    // Normalize <path> to <asset-path> and unwrap <filepath> before
    // passing the remaining text through Markdown. Keep the path text so the
    // WebUI file-reference renderer can turn workspace paths into links.
    .replace(/<(?:asset-path|path|filepath)\b[^>]*>([\s\S]*?)<\/(?:asset-path|path|filepath)\s*>/giu, "$1")
    .replace(/<video-generation-options\b[^>]*>[\s\S]*?<\/video-generation-options\s*>/giu, "")
    .replace(/<\/?(user-provided-context|mavis-chat-context|html-selection-context)\b[^>]*>/giu, "")
    .trim();
}

function projectReplyMavisThinking(content: string, messageId: string): { content: string; parts: ReplyMessagePart[] } {
  const parts: ReplyMessagePart[] = [];
  const cleaned = content.replace(/<mavis-thinking\b[^>]*>([\s\S]*?)<\/mavis-thinking\s*>/giu, (_match, body: string) => {
    const text = body.trim();
    if (text) {
      const id = `mavis-thinking-${messageId}-${parts.length}`;
      parts.push({ id, partId: id, type: "thinking", content: text });
    }
    return "";
  });
  return { content: cleaned, parts };
}

/** Build parts in the transcript's order: thinking, text, then tool calls. */
export function projectReplyMessageParts(
  message: ReplyMessageForParts,
  streaming = false,
): readonly ReplyMessagePart[] {
  // Typed system events are classified before ordinary text: internal state
  // (todo, public/recovery lifecycle and progress) produces no dialogue
  // bubble, while runtime.warning keeps its dedicated row below.
  const systemEvent = classifyReplySystemEventMessage(message);
  if (systemEvent?.hidden) return [];
  if (Array.isArray(message.parts) && message.parts.length > 0) {
    const ordered: ReplyMessagePart[] = [];
    for (const [index, raw] of message.parts.entries()) {
      const type = stringValue(raw, "type");
      const sourceId = stringValue(raw, "id");
      const id = sourceId ?? `part-${index}`;
      const partId = sourceId ?? `${message.msgId}-part-${index}`;
      const content = stringValue(raw, "content") ?? "";
      if (type === "thinking" || type === "cognitive_text" || type === "cognitive" || type === "compaction") {
        const kind = stringValue(raw, "kind");
        ordered.push(type === "thinking"
          ? { id, partId, type: "thinking", content, ...(kind ? { kind } : {}) }
          : { id, partId, type: type === "compaction" ? "compaction" : "cognitive", content, ...(kind ? { kind } : {}) });
      } else if (type === "text" && content.trim()) {
        // Persisted messages may already have an ordered parts array,
        // while still carrying renderer-only XML inside a text part. Apply
        // the same special-message projection as the string `msgContent` path.
        const assetProjection = projectReplyDeliveredAssets(content, `${message.msgId}-${id}`, streaming);
        const thinkingProjection = projectReplyMavisThinking(assetProjection.content, `${message.msgId}-${id}`);
        const strippedContent = stripReplyQuestionnaireResponse(
          stripReplyInternalMessageBlocks(thinkingProjection.content),
        );
        ordered.push(...thinkingProjection.parts);
        if (strippedContent.content.trim())
          ordered.push({ id, partId, type: "text", content: strippedContent.content });
        if (strippedContent.questionnaire)
          ordered.push({ id: `${id}-questionnaire`, partId: `${partId}-questionnaire`, type: "questionnaire_response", summary: strippedContent.questionnaire });
        ordered.push(...assetProjection.parts);
      }
      else if (type === "tool_call") {
        const call = recordValue(raw.tool_call) ?? recordValue(raw.toolCall);
        if (call) ordered.push({ id, partId, type: "tool_call", toolCall: call });
      } else if (type === "agent_joined") {
        ordered.push({ id, partId, type: "agent_joined", agent: recordValue(raw.agent) ?? raw });
      } else if (type === "delegation") {
        const data = recordValue(raw.message) ?? recordValue(raw.delegation) ?? raw;
        const delegations: Record<string, unknown>[] = Array.isArray(raw.delegations)
          ? raw.delegations.flatMap((value: unknown) => {
              const entry = recordValue(value);
              return entry ? [entry] : [];
            })
          : [data];
        for (const [delegationIndex, message] of delegations.entries()) {
          ordered.push({
            id: delegations.length > 1 ? `${id}-${delegationIndex}` : id,
            partId: delegations.length > 1 ? `${partId}-${delegationIndex}` : partId,
            type: "delegation",
            message,
          });
        }
      }
    }
    // PTC: an outer `run_code` row is replaced by its child calls before the
    // synthetic (attachment/asset) parts are appended, so those keep their
    // place at the end of the message.
    return [...flattenPtcParts(ordered).parts, ...projectReplySyntheticParts(message)];
  }
  // A `runtime.warning` SystemEvent envelope is persisted JSON, but this one
  // is the user's to read. Reached only on the msgContent path: the parts
  // branch above has already returned, so a message that carries parts
  // keeps its tool calls and thinking even if its content also looks
  // like an envelope.
  if (systemEvent?.warning)
    return [{
      id: `runtime-warning-${message.msgId}`,
      partId: `runtime-warning-${message.msgId}`,
      type: "runtime_warning",
      warning: systemEvent.warning,
    }];
  const parts: ReplyMessagePart[] = [];
  if (message.thinkingContent?.trim()) {
    parts.push({
      id: "thinking",
      partId: "thinking",
      type: "thinking",
      content: message.thinkingContent,
      ...(typeof message.thinkingDurationMs === "number"
        ? { durationMs: message.thinkingDurationMs }
        : {}),
    });
  }
  const assetProjection = projectReplyDeliveredAssets(message.msgContent ?? "", message.msgId, streaming);
  const thinkingProjection = projectReplyMavisThinking(assetProjection.content, message.msgId);
  parts.push(...thinkingProjection.parts);
  const strippedContent = stripReplyQuestionnaireResponse(stripReplyInternalMessageBlocks(thinkingProjection.content));
  if (strippedContent.content.trim()) {
    parts.push({
      id: "text",
      partId: "text",
      type: "text",
      content: strippedContent.content,
    });
  }
  if (strippedContent.questionnaire) {
    parts.push({
      id: `questionnaire-response-${message.msgId}`,
      partId: `questionnaire-response-${message.msgId}`,
      type: "questionnaire_response",
      summary: strippedContent.questionnaire,
    });
  }
  if (assetProjection.parts.length) parts.push(...assetProjection.parts);
  for (const [index, toolCall] of (message.toolCalls ?? []).entries()) {
    // The normalised history view names the call `toolCallId`, not `id`; using
    // only `id` here gave every history call a positional part id, so a PTC
    // child could never match its program after a reload.
    const toolId = ptcToolCallId(toolCall) ?? `tool-${index}`;
    parts.push({ id: toolId, partId: toolId, type: "tool_call", toolCall });
  }
  // Wire message type 3 is a file/attachment-only row. Give the ordinary
  // attachment renderer a text-shaped anchor even when the record has no
  // caption; this keeps the attachment visible instead of dropping the row.
  if (parts.length === 0 && (message.attachments?.length ?? 0) > 0)
    parts.push({ id: `attachments-${message.msgId}`, partId: `attachments-${message.msgId}`, type: "text", content: "" });
  return [...flattenPtcParts(parts).parts, ...projectReplySyntheticParts(message)];
}

/**
 * Strip a `<questionnaire-response>…</questionnaire-response>` block from the
 * visible user message and return both the cleaned text and a parsed
 * `questionnaire_response` record. The runtime serializes the user's reply as
 * the XML payload followed by the human-readable Q/A summary; without this
 * strip the bubble would surface the raw XML to the reader.
 */
export interface StrippedQuestionnaire {
  readonly content: string;
  readonly questionnaire?: ReplyQuestionnaireResponseSummary;
}

const QUESTIONNAIRE_RESPONSE_BLOCK = /<questionnaire-response>[\s\S]*?<\/questionnaire-response>/g;

export function stripReplyQuestionnaireResponse(text: string): StrippedQuestionnaire {
  if (!text) return { content: "" };
  let extracted: ReplyQuestionnaireResponseSummary | undefined;
  let cleaned = text;
  let match: RegExpExecArray | null;
  QUESTIONNAIRE_RESPONSE_BLOCK.lastIndex = 0;
  while ((match = QUESTIONNAIRE_RESPONSE_BLOCK.exec(text)) !== null) {
    const block = match[0];
    const matchIndex = match.index ?? 0;
    if (!extracted) extracted = parseReplyQuestionnaireResponsePayload(text, block, matchIndex);
    cleaned = cleaned.replace(block, "");
  }
  cleaned = cleaned.replace(/^\s*\n+/, "").replace(/\n+\s*$/, "");
  return extracted ? { content: cleaned, questionnaire: extracted } : { content: cleaned };
}

/**
 * Parse a `<questionnaire-response>` block together with the trailing
 * `Q:` / `A:` text that the runtime appends after `</questionnaire-response>`.
 *
 * Earlier the helper only received the matched XML block and never saw the
 * trailing Q/A lines, so the rendered card had to fall back to raw markup.
 * Now we receive the full source string and the block's match offset, so we
 * can locate the trailing text, prefer its human-readable question text, and
 * still pull `requestId` / `schemaVersion` / `submittedAt` / `mode` /
 * `responseSource` / `featureKey` from the XML.
 */
function parseReplyQuestionnaireResponsePayload(
  fullText: string,
  block: string,
  matchIndex: number,
): ReplyQuestionnaireResponseSummary {
  const requestId =
    extractReplyXmlElement(block, "requestId") ?? extractReplyXmlElement(block, "request_id") ?? "";
  const schemaVersion = extractReplyXmlElement(block, "schemaVersion");
  const submittedAt = extractReplyXmlElement(block, "submittedAt");
  const mode = extractReplyXmlElement(block, "mode");
  const source =
    extractReplyXmlElement(block, "responseSource") ?? extractReplyXmlElement(block, "source");
  const featureKey = extractReplyXmlElement(block, "featureKey");

  const trailingText = fullText.slice(matchIndex + block.length);
  const trailing = parseReplyTrailingQuestionnaireLines(trailingText);

  // Fall back to the XML `<answer>` blocks when the trailing text is empty
  // (older payloads) or when the trailing text didn't pair up cleanly.
  const answers: ReplyQuestionnaireResponseAnswer[] =
    trailing && trailing.pairs.length > 0
      ? [...trailing.pairs]
      : extractReplyAnswerPairsFromXml(block);
  if (answers.length === 0) {
    answers.push({ question: "Questionnaire", labels: ["(未选择)"] });
  }
  return {
    requestId,
    ...(schemaVersion ? { schemaVersion } : {}),
    ...(submittedAt ? { submittedAt } : {}),
    ...(mode ? { mode } : {}),
    ...(source ? { source } : {}),
    ...(featureKey ? { featureKey } : {}),
    answers,
  };
}

interface TrailingQuestionnaire {
  readonly pairs: readonly ReplyQuestionnaireResponseAnswer[];
}

/**
 * Parse the `Q:` / `A:` lines that follow the `</questionnaire-response>`
 * closing tag. The runtime emits one pair per question and uses two-space
 * trailing whitespace to mark a soft break, so the formatter output reads
 * as Markdown prose. We treat each `Q:` line as the start of a new pair
 * and accumulate `A:` lines until the next `Q:` (or end of input).
 */
function parseReplyTrailingQuestionnaireLines(text: string): TrailingQuestionnaire | undefined {
  const trimmed = text.replace(/^\s*\n+/, "").trim();
  if (!trimmed) return undefined;
  const lines = trimmed.split(/\r?\n/);
  const pairs: ReplyQuestionnaireResponseAnswer[] = [];
  let current: ReplyQuestionnaireResponseAnswer | undefined;
  for (const raw of lines) {
    const line = raw.replace(/\s+$/, "").replace(/^  $/, "").trim();
    if (!line) continue;
    if (line.startsWith("Q:")) {
      if (current) pairs.push(current);
      current = { question: line.replace(/^Q:\s*/, "").trim(), labels: [] };
    } else if (line.startsWith("A:")) {
      const label = line.replace(/^A:\s*/, "").trim();
      if (!label) continue;
      if (current) {
        current = { ...current, labels: [...current.labels, label] };
      } else {
        // `A:` line without a preceding `Q:` — synthesize a placeholder
        // question so we never surface an empty pair.
        current = { question: "Questionnaire", labels: [label] };
      }
    } else if (current && current.labels.length > 0) {
      // Continuation of the previous A: line — fold it in so multi-line
      // answers (Markdown tables, code blocks) keep their structure.
      const last = current.labels[current.labels.length - 1];
      current = { ...current, labels: [...current.labels.slice(0, -1), `${last}\n${line}`] };
    }
  }
  if (current) pairs.push(current);
  return pairs.length > 0 ? { pairs } : undefined;
}

/**
 * Walk the `<answer>` blocks inside the XML and build a question/answer pair
 * per step. The XML only carries the option IDs (`<item>id</item>`), so the
 * rendered label is the ID itself — the renderer tags these as step ids so
 * the reader can tell apart option IDs from human-readable labels.
 */
function extractReplyAnswerPairsFromXml(block: string): ReplyQuestionnaireResponseAnswer[] {
  const pairs: ReplyQuestionnaireResponseAnswer[] = [];
  const answerRegex = /<answer>([\s\S]*?)<\/answer>/g;
  let match: RegExpExecArray | null;
  while ((match = answerRegex.exec(block)) !== null) {
    const inner = match[1] ?? "";
    const stepId = extractReplyXmlElement(inner, "stepId") ?? "step";
    if (/<skipped>\s*true\s*<\/skipped>/i.test(inner)) {
      pairs.push({ question: stepId, labels: ["(已跳过)"] });
      continue;
    }
    const optionRegex = /<item>([\s\S]*?)<\/item>/g;
    const labels: string[] = [];
    let optionMatch: RegExpExecArray | null;
    while ((optionMatch = optionRegex.exec(inner)) !== null) {
      const label = unescapeXml((optionMatch[1] ?? "").trim());
      if (label) labels.push(label);
    }
    const otherTextMatch = /<otherText>([\s\S]*?)<\/otherText>/i.exec(inner);
    if (otherTextMatch) {
      const otherText = unescapeXml((otherTextMatch[1] ?? "").trim());
      if (otherText) labels.push(`其他: ${otherText}`);
    }
    pairs.push({
      question: stepId,
      labels: labels.length > 0 ? labels : ["(未选择)"],
    });
  }
  return pairs;
}

function extractReplyXmlElement(block: string, tag: string): string | undefined {
  const regex = new RegExp(`<${tag}>([\\s\\S]*?)</${tag}>`);
  const match = regex.exec(block);
  if (!match) return undefined;
  return unescapeXml((match[1] ?? "").trim());
}

function unescapeXml(text: string): string {
  return text
    .replace(/&apos;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/&gt;/g, ">")
    .replace(/&lt;/g, "<")
    .replace(/&amp;/g, "&");
}

/** Read the per-message diff view off a wire message, accepting flat or rawJson shapes. */
export function readReplyMessageDiff(message: WebuiClientMessage): WebuiTurnDiffView | undefined {
  const raw = (() => {
    if (message.rawJson) {
      try {
        return recordValue(JSON.parse(message.rawJson));
      } catch {
        return undefined;
      }
    }
    return recordValue(message);
  })();
  const meta = message.meta ?? recordValue(raw?.meta);
  const rawFiles = message.fileChanges ?? raw?.file_changes ?? raw?.fileChanges ?? meta?.file_changes ?? meta?.fileChanges;
  const fileChanges = Array.isArray(rawFiles)
    ? rawFiles.flatMap((file): WebuiFileDiffInfoView[] => {
        const value = recordValue(file);
        if (!value || typeof value.file !== "string") return [];
        return [{
          file: value.file,
          additions: typeof value.additions === "number" ? value.additions : 0,
          deletions: typeof value.deletions === "number" ? value.deletions : 0,
          ...(typeof value.status === "string" ? { status: value.status } : {}),
        }];
      })
    : undefined;
  const sourceMessageId = message.sourceMessageId ?? stringValue(raw ?? undefined, "sourceMessageId") ?? stringValue(meta, "sourceMessageId");
  const changeSetId = message.changeSetId ?? stringValue(raw ?? undefined, "changeSetId") ?? stringValue(meta, "changeSetId");
  const status = message.turnDiffStatus ?? stringValue(raw ?? undefined, "turnDiffStatus") ?? stringValue(meta, "turnDiffStatus");
  const revertedAt = message.revertedAt ?? numberValue(raw?.revertedAt) ?? numberValue(meta?.revertedAt);
  const canUndo = message.canUndo ?? booleanValue(raw?.canUndo) ?? booleanValue(meta?.canUndo);
  const canReapply = message.canReapply ?? booleanValue(raw?.canReapply) ?? booleanValue(meta?.canReapply);
  if (!fileChanges?.length && !sourceMessageId && !changeSetId && !status) return undefined;
  return {
    ...(fileChanges?.length ? { fileChanges } : {}),
    ...(sourceMessageId ? { sourceMessageId } : {}),
    ...(changeSetId ? { changeSetId } : {}),
    ...(status ? { status } : {}),
    ...(revertedAt !== undefined ? { revertedAt } : {}),
    ...(canUndo !== undefined ? { canUndo } : {}),
    ...(canReapply !== undefined ? { canReapply } : {}),
  };
}

/** Project the raw wire attachments into the component-facing attachment shape. */
export function projectReplyMessageAttachments(
  attachments: readonly unknown[] | undefined,
): readonly WebuiMessageAttachment[] | undefined {
  if (!attachments || attachments.length === 0) return undefined;
  const projected: WebuiMessageAttachment[] = [];
  for (const entry of attachments) {
    if (!entry || typeof entry !== "object" || Array.isArray(entry)) continue;
    const record = entry as Record<string, unknown>;
    const id = stringValue(record, "id") ?? stringValue(record, "attachment_id") ?? `${projected.length}-`;
    const typeValue = stringValue(record, "type") ?? stringValue(record, "attachment_type");
    const type: WebuiMessageAttachment["type"] = typeValue === "file" ? "file" : "image";
    const fileName = stringValue(record, "file_name") ?? stringValue(record, "fileName") ?? stringValue(record, "name") ?? id;
    projected.push({
      id,
      type,
      file_name: fileName,
      ...(stringValue(record, "file_path") ?? stringValue(record, "filePath")
        ? { file_path: stringValue(record, "file_path") ?? stringValue(record, "filePath") }
        : {}),
      ...(stringValue(record, "preview_url") ?? stringValue(record, "previewUrl")
        ? { preview_url: stringValue(record, "preview_url") ?? stringValue(record, "previewUrl") }
        : {}),
      ...(stringValue(record, "desktop_path") ?? stringValue(record, "desktopPath")
        ? { desktop_path: stringValue(record, "desktop_path") ?? stringValue(record, "desktopPath") }
        : {}),
      ...(stringValue(record, "mime_type") ?? stringValue(record, "mimeType")
        ? { mime_type: stringValue(record, "mime_type") ?? stringValue(record, "mimeType") }
        : {}),
      ...(typeof record.file_size === "number" ? { file_size: record.file_size } : {}),
      ...(stringValue(record, "src") ? { src: stringValue(record, "src") } : {}),
    });
  }
  return projected.length > 0 ? projected : undefined;
}

// An ambiguous prefix becomes literal text on settlement, even if the wire object is unchanged.
const replyMessageProjectionCache = new WeakMap<WebuiClientMessage, { streaming: boolean; items: ReplyTranscriptItem[] }>();

/** Convert one wire message into ordered reply items in source order. */
export function projectReplyMessage(message: WebuiClientMessage, streaming = false): ReplyTranscriptItem[] {
  const cached = replyMessageProjectionCache.get(message);
  if (cached?.streaming === streaming) return cached.items;
  const normalized = normalizeWebuiClientMessage(message);
  const orderedItems: ReplyTranscriptItem[] = [];
  const attachments = projectReplyMessageAttachments(normalized.attachments);
  const messageUsage = readMessageUsage(normalized);
  const common = {
    messageId: normalized.msgId,
    ...(normalized.turnId ? { turnId: normalized.turnId } : {}),
    ...(normalized.sourceMessageId ? { sourceMessageId: normalized.sourceMessageId } : {}),
    ...(normalized.timestamp !== undefined ? { timestamp: normalized.timestamp } : {}),
    ...(messageUsage ? { usage: messageUsage } : {}),
  };
  for (const part of projectReplyMessageParts(normalized, streaming)) {
    let item: ReplyTranscriptItem | undefined;
    if (part.type === "thinking") {
      item = {
        kind: "thinking",
        text: part.content,
        ...common,
        ...(part.durationMs !== undefined ? { durationMs: part.durationMs } : {}),
        ...(normalized.actions ? { actions: normalized.actions } : {}),
        ...(attachments ? { attachments } : {}),
      };
    } else if (part.type === "text") {
      const textFields = {
        text: part.content,
        ...common,
        ...(normalized.actions ? { actions: normalized.actions } : {}),
        ...(normalized.source === "thread-goal" || normalized.kind === "goal" ? { isGoal: true } : {}),
        ...(attachments ? { attachments } : {}),
      };
      item = normalized.role === "user"
        ? { kind: "user", ...textFields }
        : { kind: "assistant", ...textFields };
    } else if (part.type === "tool_call") {
      item = { kind: "tool", tools: [part.toolCall], ...common };
    } else if (part.type === "cognitive" || part.type === "compaction") {
      item = { kind: "activity", activityType: part.type, text: part.content, ...common };
    } else if (part.type === "delegation") {
      item = {
        kind: "activity",
        activityType: "delegation",
        detail: part.message,
        ...(typeof part.message.content === "string" ? { text: part.message.content } : {}),
        ...common,
      };
    } else if (part.type === "agent_joined") {
      item = { kind: "activity", activityType: "agent_joined", detail: part.agent, ...common };
    } else if (part.type === "asset_list") {
      item = { kind: "activity", activityType: "asset_list", detail: { assets: part.assets }, ...common };
    } else if (part.type === "questionnaire_response") {
      item = { kind: "questionnaire_response", summary: part.summary, ...common };
    } else if (part.type === "runtime_warning") {
      item = { kind: "activity", activityType: "runtime_warning", text: part.warning.message, warning: part.warning, ...common };
    }
    if (item) orderedItems.push(part.partId ? { ...item, partId: part.partId } : item);
  }
  const diff = readReplyMessageDiff(message);
  if (diff && orderedItems.length > 0) {
    const last = orderedItems.length - 1;
    const lastItem = orderedItems[last];
    if (lastItem && (lastItem.kind === "user" || lastItem.kind === "assistant" || lastItem.kind === "thinking" || lastItem.kind === "tool")) {
      orderedItems[last] = { ...lastItem, diff };
    }
  }
  replyMessageProjectionCache.set(message, { streaming, items: orderedItems });
  return orderedItems;
}
