// The settle comparison: a settled turn may only be replaced by a page that is
// at least as complete as the live view was.
//
// This is the pure half of the bug where the reply's file row and picture
// appeared and then vanished a moment later: the persisted page carried the
// text first and the delivered file second, and a page that merely *had* the
// message was accepted.
import { describe, expect, it } from "vitest";

import {
  isWebuiObservedMessagePersisted,
} from "../../src/client/features/transcript/projection/settled-turn.js";

const FLOWER = '<deliver-assets><media src="/synthetic/workspace/flower.svg" name="极简 SVG 花朵" /></deliver-assets>';

describe("observed content evidence", () => {
  it("accepts a completed tool without mistaking its earlier running state for missing content", () => {
    const observed = { id: "tool-message", answer: "Done", thinking: "", toolCalls: [{ id: "call", name: "bash", status: "running" }] };
    expect(isWebuiObservedMessagePersisted(observed, {
      msgId: "tool-message", msgContent: "Done", toolCalls: [{ id: "call", name: "bash", status: "completed", output: "result" }],
    })).toBe(true);
    expect(isWebuiObservedMessagePersisted(observed, {
      msgId: "tool-message", msgContent: "Done", toolCalls: [{ id: "different-call", name: "bash", status: "completed" }],
    })).toBe(false);
  });
  it("rejects equal-length different prose and different assets with equal counts", () => {
    const observed = { id: "m", answer: `AAAA${FLOWER}`, thinking: "" };
    expect(isWebuiObservedMessagePersisted(observed, { msgId: "m", msgContent: `BBBB${FLOWER}` })).toBe(false);
    expect(isWebuiObservedMessagePersisted(observed, { msgId: "m", msgContent: `AAAA${FLOWER.replace("flower.svg", "other.svg")}` })).toBe(false);
    expect(isWebuiObservedMessagePersisted(observed, { msgId: "m", msgContent: `AAAA${FLOWER}` })).toBe(true);
  });
});

function live(msgId: string, msgContent: string) {
  return { id: msgId, answer: msgContent, thinking: "" };
}

describe("observed message persistence", () => {
  it("rejects a page whose message is still being written", () => {
    // The reported shape: the text is persisted, the delivered file is not yet.
    const expected = live("m-two-step", `画好了，见附件。\n\n${FLOWER}`);
    expect(isWebuiObservedMessagePersisted(expected, { msgId: "m-two-step", msgContent: "画好了，见附件。" })).toBe(false);
  });

  it("accepts the page once the delivered file lands with it", () => {
    const expected = live("m-two-step", `画好了，见附件。\n\n${FLOWER}`);
    expect(
      isWebuiObservedMessagePersisted(expected, { msgId: "m-two-step", msgContent: `画好了，见附件。\n\n${FLOWER}` }),
    ).toBe(true);
  });

  it("rejects a persisted reply that has prose but not its Markdown image link", () => {
    const expected = live("m-markdown-image", "花朵已生成。\n\n- [flower.svg — 极简五瓣花](flower.svg)");
    expect(isWebuiObservedMessagePersisted(expected, { msgId: "m-markdown-image", msgContent: "花朵已生成。" })).toBe(false);
  });

  it("rejects a page that does not carry the turn at all", () => {
    const expected = live("m-live", "画好了");
    expect(isWebuiObservedMessagePersisted(expected, { msgId: "history-A", msgContent: "older" })).toBe(false);
  });

  it("rejects a page whose copy of the reply is shorter than what was shown", () => {
    const expected = live("m-live", "画好了，见附件，这朵花有茎和叶子。");
    expect(isWebuiObservedMessagePersisted(expected, { msgId: "m-live", msgContent: "画好了" })).toBe(false);
  });

  it("accepts a page that carries more than was shown", () => {
    // A later read may hold a further message or a longer tail; that is the
    // page catching up, never a reason to read again.
    const expected = live("m-live", "画好了");
    expect(
      isWebuiObservedMessagePersisted(expected, { msgId: "m-live", msgContent: "画好了，另外附上一张图。" }),
    ).toBe(true);
  });

  it("accepts an empty observed message with the same durable identity", () => {
    expect(isWebuiObservedMessagePersisted(live("empty", ""), { msgId: "empty" })).toBe(true);
  });
});

describe("real runtime history shapes", () => {
  const args = JSON.stringify({ path: "repro.txt", content: "synthetic content\n" });
  const result = JSON.stringify({ content: [{ type: "text", text: "Successfully wrote 18 bytes" }] });
  const observedTool = {
    tool_name: "write",
    tool_call_id: "call-write-1",
    tool_call_status: 2,
    tool_call_args: args,
    tool_call_result_data: result,
    tool_call_duration_ms: 25,
  };
  const durableTool = {
    toolName: "write",
    toolCallId: "call-write-1",
    toolCallStatus: 2,
    toolCallArgs: args,
    toolCallResultData: result,
  };
  const observedMessage = {
    id: "assistant-tool-1",
    answer: "",
    thinking: "Synthetic reasoning before the tool call.",
    toolCalls: [observedTool],
  };
  const durableMessage = {
    msgId: "assistant-tool-1",
    role: "assistant",
    msgContent: "",
    thinkingContent: "Synthetic reasoning before the tool call.",
    toolCalls: [durableTool],
  };

  it("matches the live snake_case tool call to the persisted camelCase view", () => {
    expect(isWebuiObservedMessagePersisted(observedMessage, durableMessage)).toBe(true);
    // The wire-only duration is not durable message content.
    expect(durableMessage.toolCalls?.[0] && "tool_call_duration_ms" in durableMessage.toolCalls[0]).toBe(false);
  });

  it("still rejects a persisted tool result that is missing or different", () => {
    expect(isWebuiObservedMessagePersisted(observedMessage, {
      ...durableMessage,
      toolCalls: [{ ...durableTool, toolCallResultData: undefined }],
    })).toBe(false);
    expect(isWebuiObservedMessagePersisted(observedMessage, {
      ...durableMessage,
      toolCalls: [{ ...durableTool, toolCallResultData: result.replace("18", "17") }],
    })).toBe(false);
    expect(isWebuiObservedMessagePersisted(observedMessage, {
      ...durableMessage,
      thinkingContent: "Different reasoning.",
    })).toBe(false);
  });

  it("matches nested PTC child calls after both sides flatten the outer program", () => {
    const outerArgs = JSON.stringify({ description: "read via ptc", code: "return await tools.read({ path: 'repro.txt' })" });
    const childResult = JSON.stringify({ content: [{ type: "text", text: "synthetic content\n" }] });
    const observed = {
      id: "assistant-ptc-1",
      answer: "",
      thinking: "Synthetic reasoning before PTC.",
      toolCalls: [
        { tool_name: "run_code", tool_call_id: "call-outer-1", tool_call_status: 2, tool_call_args: outerArgs, tool_call_result_data: "outer result", tool_call_duration_ms: 131 },
        {
          tool_name: "read",
          tool_call_id: "child-read-1",
          parent_tool_call_id: "call-outer-1",
          tool_call_status: 2,
          tool_call_args: JSON.stringify({ path: "repro.txt" }),
          tool_call_result_data: childResult,
          tool_call_duration_ms: 23,
        },
      ],
    };
    const durable = {
      msgId: "assistant-ptc-1",
      role: "assistant",
      msgContent: "",
      thinkingContent: "Synthetic reasoning before PTC.",
      toolCalls: [
        { toolName: "run_code", toolCallId: "call-outer-1", toolCallStatus: 2, toolCallArgs: outerArgs, toolCallResultData: "outer result" },
        {
          toolName: "read",
          toolCallId: "child-read-1",
          parentToolCallId: "call-outer-1",
          toolCallStatus: 2,
          toolCallArgs: JSON.stringify({ path: "repro.txt" }),
          toolCallResultData: childResult,
        },
      ],
    };
    expect(isWebuiObservedMessagePersisted(observed, durable)).toBe(true);
    expect(isWebuiObservedMessagePersisted(observed, {
      ...durable,
      toolCalls: [durable.toolCalls[0]!],
    })).toBe(false);
    expect(isWebuiObservedMessagePersisted(observed, {
      ...durable,
      toolCalls: [durable.toolCalls[0]!, { ...durable.toolCalls[1]!, toolCallResultData: childResult.replace("synthetic", "changed") }],
    })).toBe(false);
  });

  it("normalizes plugin provenance aliases without weakening their content check", () => {
    const observed = {
      id: "assistant-skill-1",
      answer: "",
      thinking: "",
      toolCalls: [{
        tool_name: "skill",
        tool_call_id: "call-skill-1",
        tool_call_status: 2,
        tool_call_args: "{}",
        tool_call_result_data: "ok",
        plugin_provenances: [{
          plugin_name: "demo",
          plugin_version: "1.0.0",
          source: 1,
          capability_type: 3,
          capability_name: "review",
        }],
      }],
    };
    const durable = {
      msgId: "assistant-skill-1",
      role: "assistant",
      msgContent: "",
      toolCalls: [{
        toolName: "skill",
        toolCallId: "call-skill-1",
        toolCallStatus: 2,
        toolCallArgs: "{}",
        toolCallResultData: "ok",
        pluginProvenances: [{
          pluginName: "demo",
          pluginVersion: "1.0.0",
          source: 1,
          capabilityType: 3,
          capabilityName: "review",
        }],
      }],
    };
    expect(isWebuiObservedMessagePersisted(observed, durable)).toBe(true);
    expect(isWebuiObservedMessagePersisted(observed, {
      ...durable,
      toolCalls: [{
        ...durable.toolCalls[0]!,
        pluginProvenances: [{ ...durable.toolCalls[0]!.pluginProvenances![0]!, capabilityName: "other" }],
      }],
    })).toBe(false);
  });

  it("matches a user message only after its durable identity lands", () => {
    const observed = {
      id: "msg-user-v1-temporary",
      role: "user" as const,
      answer: "hello durable history",
      thinking: "",
    };
    expect(isWebuiObservedMessagePersisted(observed, {
      msgId: "msg-user-v1-temporary",
      role: "user",
      msgContent: "hello durable history",
    })).toBe(true);
    expect(isWebuiObservedMessagePersisted(observed, {
      msgId: "msg-user-v1-other",
      role: "user",
      msgContent: "hello durable history",
    })).toBe(false);
  });

  it("normalizes durable rawJson parts the same way the transcript renders them", () => {
    const observed = {
      id: "assistant-parts-1",
      answer: "Assembling the result.",
      thinking: "Checking the parts.",
      toolCalls: [observedTool],
    };
    const durable = {
      msgId: "assistant-parts-1",
      role: "assistant",
      rawJson: JSON.stringify({
        msg_id: "assistant-parts-1",
        msg_content: "Assembling the result.",
        thinking_content: "Checking the parts.",
        parts: [
          { id: "think", type: "thinking", content: "Checking the parts." },
          { id: "text", type: "text", content: "Assembling the result." },
          { id: "tool", type: "tool_call", tool_call: observedTool },
        ],
      }),
    };
    expect(isWebuiObservedMessagePersisted(observed, durable)).toBe(true);
  });
});
