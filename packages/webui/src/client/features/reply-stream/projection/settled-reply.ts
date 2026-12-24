// Whether durable history already covers an observed live reply record: the
// ordered parts and asset identities must match, allowing an appended durable
// tail. Completion of delivery alone is not evidence persistence caught up.

import { projectReplyMessageParts } from "./message-blocks.js";
import { toolCallStatus } from "./tool-blocks.js";
import type { ReplyObservedRecord } from "../contracts/reply-stream.js";
import type { WebuiClientMessage } from "../../transcript/contracts/message-view.js";
import { normalizeWebuiClientMessage } from "../../transcript/contracts/message-stream.js";

const TOOL_CALL_KEY_ALIASES: Readonly<Record<string, string>> = {
  name: "toolName", tool_name: "toolName", toolName: "toolName",
  tool_call_id: "toolCallId", toolCallId: "toolCallId", id: "toolCallId",
  tool_call_status: "status", toolCallStatus: "status", status: "status",
  tool_call_args: "toolCallArgs", toolCallArgs: "toolCallArgs",
  tool_call_args_json: "toolCallArgs", toolCallArgsJson: "toolCallArgs",
  input: "toolCallArgs", args: "toolCallArgs",
  tool_call_result_data: "toolCallResultData", toolCallResultData: "toolCallResultData",
  result: "toolCallResultData", output: "toolCallResultData",
  parent_tool_call_id: "parentToolCallId", parentToolCallId: "parentToolCallId",
  plugin_provenances: "pluginProvenances", pluginProvenances: "pluginProvenances",
  tool_call_duration_ms: "toolCallDurationMs", toolCallDurationMs: "toolCallDurationMs",
};

const PLUGIN_PROVENANCE_KEY_ALIASES: Readonly<Record<string, string>> = {
  plugin_name: "pluginName", pluginName: "pluginName",
  plugin_version: "pluginVersion", pluginVersion: "pluginVersion",
  capability_type: "capabilityType", capabilityType: "capabilityType",
  capability_name: "capabilityName", capabilityName: "capabilityName",
  icon_url: "iconUrl", iconUrl: "iconUrl",
  dark_icon_url: "darkIconUrl", darkIconUrl: "darkIconUrl",
};

/** Wire-only execution telemetry: it is not durable message content. */
const NON_DURABLE_TOOL_CALL_KEYS = new Set([
  "tool_call_duration_ms", "toolCallDurationMs",
  "tool_call_args_delta", "toolCallArgsDelta",
]);

function containsObservedValue(expected: unknown, actual: unknown): boolean {
  if (Object.is(expected, actual)) return true;
  if (Array.isArray(expected))
    return Array.isArray(actual) &&
      expected.every((item, index) => containsObservedValue(item, actual[index]));
  if (expected && typeof expected === "object") {
    if (!actual || typeof actual !== "object") return false;
    return Object.entries(expected).every(([key, value]) =>
      value === undefined || containsObservedValue(value, (actual as Record<string, unknown>)[key]),
    );
  }
  return false;
}

function canonicalPluginProvenances(value: unknown): unknown {
  if (!Array.isArray(value)) return value;
  return value.map((item) => {
    if (!item || typeof item !== "object" || Array.isArray(item)) return item;
    const canonical: Record<string, unknown> = {};
    for (const [key, field] of Object.entries(item as Record<string, unknown>)) {
      if (field === undefined) continue;
      const name = PLUGIN_PROVENANCE_KEY_ALIASES[key] ?? key;
      if (!(name in canonical)) canonical[name] = field;
    }
    return canonical;
  });
}

function canonicalToolCall(tool: Record<string, unknown>): Record<string, unknown> {
  const canonical: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(tool)) {
    if (value === undefined || NON_DURABLE_TOOL_CALL_KEYS.has(key)) continue;
    const name = TOOL_CALL_KEY_ALIASES[key] ?? key;
    if (name === "status") continue;
    if (!(name in canonical)) canonical[name] = value;
  }
  if (canonical.pluginProvenances !== undefined)
    canonical.pluginProvenances = canonicalPluginProvenances(canonical.pluginProvenances);
  return canonical;
}

function containsObservedTool(
  expected: Record<string, unknown>,
  actual: Record<string, unknown>,
): boolean {
  const before = toolCallStatus(expected);
  const after = toolCallStatus(actual);
  const statusCovered = before === "unknown" || before === after ||
    (before === "pending" && after !== "unknown") ||
    (before === "running" && (after === "completed" || after === "error" || after === "cancelled"));
  if (!statusCovered) return false;
  const want = canonicalToolCall(expected);
  const have = canonicalToolCall(actual);
  return Object.entries(want).every(([key, value]) =>
    containsObservedValue(value, have[key]),
  );
}

/** Compare actual ordered content and asset identities, allowing an appended durable tail. */
export function isReplyObservedPersisted(
  observed: ReplyObservedRecord,
  durable: WebuiClientMessage,
): boolean {
  if (observed.id !== durable.msgId) return false;
  const expected = projectReplyMessageParts({
    msgId: observed.id, msgContent: observed.answer, thinkingContent: observed.thinking,
    toolCalls: observed.toolCalls, parts: observed.parts,
  });
  const actual = projectReplyMessageParts(normalizeWebuiClientMessage(durable));
  let index = 0;
  return expected.every((part) => {
    for (; index < actual.length; index += 1) {
      const candidate = actual[index]!;
      if (part.type !== candidate.type) continue;
      const { id: _expectedId, ...want } = part;
      const { id: _actualId, ...have } = candidate;
      const matches = "content" in want && "content" in have
        ? typeof have.content === "string" && have.content.startsWith(want.content)
        : want.type === "tool_call" && have.type === "tool_call"
          ? containsObservedTool(want.toolCall, have.toolCall)
          : containsObservedValue(want, have);
      if (!matches) continue;
      index += 1;
      return true;
    }
    return false;
  });
}
