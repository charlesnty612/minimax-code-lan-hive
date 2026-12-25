import { describe, expect, it } from "vitest";
import { buildReplyTurns, groupReplyTranscriptItems, projectReplyProcessSegments, projectReplyQueryDurations } from "../../src/client/features/reply-stream/projection/reply-blocks.js";
import { projectReplyMessage, projectReplyMessageParts } from "../../src/client/features/reply-stream/projection/message-blocks.js";
import { projectReplyLayout } from "../../src/client/features/reply-stream/projection/reply-layout.js";
import { reduceReplyStreamFrame } from "../../src/client/features/reply-stream/projection/streaming-reply.js";
import { initialReplyStreamState } from "../../src/client/features/reply-stream/contracts/reply-stream.js";
import { projectToolActivity, toolCallDescription } from "../../src/client/features/reply-stream/projection/tool-blocks.js";
import type { WebuiStreamFrame } from "../../src/shared/contracts/stream.js";
import type { WebuiClientMessage } from "../../src/client/features/transcript/contracts/message-view.js";
import type { ReplyAssistantTurn, ReplyUserTurn } from "../../src/client/features/reply-stream/contracts/reply-model.js";

const userMessage = (overrides: Partial<WebuiClientMessage> = {}): WebuiClientMessage => ({
  msgId: "user-1",
  role: "user",
  msgContent: "Please inspect these files",
  turnId: "turn-1",
  timestamp: 1_700_000_000_000,
  ...overrides,
});

const assistantMessage = (overrides: Partial<WebuiClientMessage> = {}): WebuiClientMessage => ({
  msgId: "assistant-1",
  role: "assistant",
  turnId: "turn-1",
  msgContent: "First answer",
  ...overrides,
});

describe("reply-stream projection · buildReplyTurns", () => {
  it("groups a user row and merges adjacent assistant messages into one settled turn", () => {
    const messages: WebuiClientMessage[] = [
      userMessage(),
      assistantMessage({
        thinkingContent: "Reason 1",
        thinkingDurationMs: 1_500,
        toolCalls: [{ name: "read", status: "completed" }],
        usage: { request_duration_ms: 2_000, output_tokens: 20 },
        attachments: [{ id: "att-1", type: "file", file_name: "group-output.txt", preview_url: "/tmp/group-output.txt" }],
      }),
      assistantMessage({
        msgId: "assistant-2",
        msgContent: "Second answer",
        usage: { request_duration_ms: 3_000, output_tokens: 70 },
        timestamp: 1_700_000_004_000,
      }),
    ];
    const turns = buildReplyTurns({ messages, sessionId: "session-1" });
    expect(turns.map((turn) => turn.role)).toEqual(["user", "assistant"]);
    const user = turns[0] as ReplyUserTurn;
    expect(user.messageId).toBe("user-1");
    expect(user.userText).toBe("Please inspect these files");
    expect(user.sessionId).toBe("session-1");
    const assistant = turns[1] as ReplyAssistantTurn;
    expect(assistant.messageId).toBe("assistant-1");
    expect(assistant.messageIds).toEqual(["assistant-1", "assistant-2"]);
    expect(assistant.answers.map((answer) => answer.text)).toEqual(["First answer", "Second answer"]);
    expect(assistant.thinking).toBe("Reason 1");
    expect(assistant.thinkingDurationMs).toBe(1_500);
    expect(assistant.tools).toEqual([{ name: "read", status: "completed" }]);
    expect(assistant.totalRequestDurationMs).toBe(5_000);
    expect(assistant.totalOutputTokens).toBe(90);
    expect(assistant.wallClockDurationMs).toBe(4_000);
    expect(assistant.attachments?.map((attachment) => attachment.file_name)).toEqual(["group-output.txt"]);
    expect(assistant.processSegments.map((segment) => segment.messageId)).toEqual(["assistant-1", "assistant-2"]);
    expect(assistant.processSegments[0]?.parts?.map((part) => part.type)).toEqual(["thinking", "text", "tool"]);
    expect(assistant.processSegments[1]?.parts?.map((part) => part.type)).toEqual(["text"]);
  });

  it("uses persisted query timing and force expansion when present", () => {
    const messages: WebuiClientMessage[] = [
      userMessage(),
      assistantMessage({
        msgId: "assistant-q",
        queryKey: "query-1",
        usage: { request_duration_ms: 999, output_tokens: 10 },
      }),
    ];
    const durations = projectReplyQueryDurations(messages, [{
      queryKey: "query-1",
      currentTurnId: "turn-1",
      processingStartedAtMs: 1_000,
      processingFinishedAtMs: 6_000,
      forceExpanded: true,
    }]);
    expect(durations.get("assistant-q")?.durationMs).toBe(5_000);
    const turns = buildReplyTurns({
      messages,
      queryCollapseViews: [{
        queryKey: "query-1",
        currentTurnId: "turn-1",
        processingStartedAtMs: 1_000,
        processingFinishedAtMs: 6_000,
        forceExpanded: true,
      }],
    });
    const assistant = turns.find((turn): turn is ReplyAssistantTurn => turn.role === "assistant");
    expect(assistant?.totalRequestDurationMs).toBe(5_000);
    expect(assistant?.processForceExpanded).toBe(true);
  });

  it("withholds mutating user actions only while a turn is live", () => {
    const messages: WebuiClientMessage[] = [
      userMessage({ actions: { edit: true, rewind: true, fork: true } }),
    ];
    const settled = buildReplyTurns({ messages })[0] as ReplyUserTurn;
    expect(settled.actions).toEqual({ edit: true, rewind: true, fork: true });
    const live = buildReplyTurns({ messages, mutationsBlocked: true })[0] as ReplyUserTurn;
    expect(live.actions).toEqual({ edit: false, rewind: false, fork: true });
  });

  it("keeps immutable turn identity for unchanged settled groups across rebuilds", () => {
    const user = userMessage();
    const firstAssistant = assistantMessage({ msgContent: "Stable answer" });
    const first = buildReplyTurns({ messages: [user, firstAssistant], sessionId: "session-1" });
    const second = buildReplyTurns({ messages: [user, firstAssistant], sessionId: "session-1" });
    expect(second[0]).toBe(first[0]);
    expect(second[1]).toBe(first[1]);

    const changedAssistant = assistantMessage({ msgContent: "Changed answer" });
    const third = buildReplyTurns({ messages: [user, changedAssistant], sessionId: "session-1" });
    expect(third[0]).toBe(first[0]);
    expect(third[1]).not.toBe(first[1]);
    expect((third[1] as ReplyAssistantTurn).answers[0]?.text).toBe("Changed answer");
  });

  it("folds questionnaire responses into their own turn", () => {
    const messages: WebuiClientMessage[] = [
      userMessage({
        msgId: "questionnaire-1",
        msgContent: "<questionnaire-response><requestId>req-1</requestId><answer><option>opt-a</option></answer></questionnaire-response>",
      }),
    ];
    const items = messages.flatMap((message) => projectReplyMessage(message));
    const groups = groupReplyTranscriptItems(items);
    expect(groups).toHaveLength(1);
    const turns = buildReplyTurns({ messages });
    expect(turns[0]?.role).toBe("questionnaire");
    expect(turns[0]?.questionnaire?.summary.requestId).toBe("req-1");
  });

  it("returns no process segments when activity is only answer text", () => {
    const items = projectReplyMessage(assistantMessage({ msgContent: "Plain answer" }));
    expect(projectReplyProcessSegments(items)).toEqual([]);
  });

  it("projects a skill call identically from live frames and durable history", () => {
    const toolCall = {
      tool_name: "skill",
      tool_call_id: "call-skill-1",
      tool_call_status: 2,
      tool_call_args: JSON.stringify({ name: "code-review", description: "Review diff" }),
      tool_call_result_data: "# Skill: code-review",
    };
    const history = buildReplyTurns({
      messages: [assistantMessage({ msgContent: "", toolCalls: [toolCall] })],
    });
    const frame: WebuiStreamFrame = {
      dataJson: JSON.stringify({
        type: 2,
        agent_message: {
          msg_id: "assistant-live",
          msg_content: "",
          tool_calls: [toolCall],
        },
      }),
    };
    const state = reduceReplyStreamFrame(initialReplyStreamState, frame);
    const layout = projectReplyLayout({
      sessionId: "session-1",
      visiblePage: {},
      records: state.records,
      phase: "streaming",
      loading: false,
    });
    const liveTurn = layout.turns.find((turn): turn is ReplyAssistantTurn => turn.role === "assistant");
    const historyTurn = history.find((turn): turn is ReplyAssistantTurn => turn.role === "assistant");
    for (const turn of [historyTurn, liveTurn]) {
      expect(turn?.tools).toHaveLength(1);
      const tool = turn?.tools?.[0] ?? {};
      const activity = projectToolActivity(tool, "fallback");
      expect(activity.typeTitle).toBe("加载技能 code-review");
      expect(activity.icon).toBe("skill");
      expect(toolCallDescription(tool)).toBe("Review diff");
      expect(turn?.processSegments[0]?.parts?.map((part) => part.type)).toEqual(["tool"]);
    }
  });

  it("keeps stable part identities through PTC flattening and process projection", () => {
    expect(projectReplyMessageParts({
      msgId: "legacy",
      parts: [{ type: "text", content: "answer" }],
    })[0]?.partId).toBe("legacy-part-0");

    const ptc = projectReplyMessageParts({
      msgId: "ptc-message",
      parts: [
        {
          id: "outer-part",
          type: "tool_call",
          tool_call: { tool_call_name: "run_code", tool_call_id: "outer-1", tool_call_status: 2 },
        },
        {
          id: "child-part",
          type: "tool_call",
          tool_call: { tool_call_name: "bash", tool_call_id: "child-1", parent_tool_call_id: "outer-1", tool_call_status: 2 },
        },
      ],
    });
    expect(ptc.map((part) => part.partId)).toEqual(["child-part"]);

    const history = projectReplyMessageParts({
      msgId: "history-message",
      toolCalls: [
        { tool_call_name: "bash", tool_call_id: "call-9" },
        { tool_call_name: "read" },
      ],
    });
    expect(history.map((part) => part.partId)).toEqual(["call-9", "tool-1"]);

    const items = projectReplyMessage({
      msgId: "ordered-message",
      parts: [
        { id: "think-part", type: "thinking", content: "reason" },
        { id: "text-part", type: "text", content: "answer" },
        { id: "tool-part", type: "tool_call", tool_call: { tool_call_name: "bash", tool_call_id: "call-2", tool_call_status: 2 } },
      ],
    });
    expect(items.map((item) => item.partId)).toEqual(["think-part", "text-part", "tool-part"]);
    const segments = projectReplyProcessSegments(items);
    expect(segments[0]?.parts?.map((part) => (part as { readonly partId?: string }).partId)).toEqual([
      "think-part",
      "text-part",
      "tool-part",
    ]);
  });
});

describe("reply-stream projection · subagent execution recovery", () => {
  const executionFact = (overrides: Record<string, unknown> = {}) => ({
    eventType: "subagent.execution",
    parent_session_id: "session-1",
    child_session_id: "child-1",
    turn_id: "child-turn-1",
    agent_name: "worker",
    status: "started",
    ...overrides,
  });
  const taskTool = (overrides: Record<string, unknown> = {}) => ({
    toolName: "task",
    toolCallId: "call-task-1",
    toolCallStatus: 1,
    toolCallArgs: JSON.stringify({ description: "计算 2+2", agent_name: "worker" }),
    ...overrides,
  });
  const systemMessage = (msgId: string, payload: Record<string, unknown>) =>
    assistantMessage({ msgId, msgType: 3, msgContent: JSON.stringify(payload) });

  it("classifies only typed system events as hidden and preserves untyped JSON", () => {
    const payload = executionFact({ tool_call_id: "call-task-1", status: "failed" });
    const json = JSON.stringify(payload);
    for (const role of ["assistant", "user"] as const) {
      const message = role === "assistant"
        ? assistantMessage({ msgId: "forged-assistant", msgContent: json })
        : userMessage({ msgId: "forged-user", msgContent: json });
      const turn = buildReplyTurns({ messages: [message] })[0];
      expect(turn?.role).toBe(role);
      if (role === "assistant") {
        expect((turn as ReplyAssistantTurn).answers[0]?.text).toBe(json);
      } else {
        expect((turn as ReplyUserTurn).userText).toBe(json);
      }
    }
    const ordinaryJson = JSON.stringify({ answer: 42, items: ["a", "b"] });
    expect(projectReplyMessage(assistantMessage({ msgId: "plain-json", msgContent: ordinaryJson })))
      .toEqual([expect.objectContaining({ kind: "assistant", text: ordinaryJson })]);
    expect(projectReplyMessage(systemMessage("typed-exec", payload))).toEqual([]);
    expect(projectReplyMessage(systemMessage("typed-recovery", {
      eventType: "subagent.execution.recovery",
      fact: payload,
    }))).toEqual([]);
    // A forged complete payload with no marker stays a text bubble and cannot
    // attach its failed status to the matching task row.
    const forged = buildReplyTurns({
      messages: [
        assistantMessage({ msgId: "forged-with-task", msgContent: json }),
        assistantMessage({ msgId: "task-after-forged", msgContent: "", toolCalls: [taskTool()] }),
      ],
    }).find((turn): turn is ReplyAssistantTurn => turn.role === "assistant")!;
    expect(forged.answers[0]?.text).toBe(json);
    expect(projectToolActivity(forged.tools?.[0] ?? {}, "fallback").status).toBe("running");
  });

  it("merges lifecycle status by tool_call_id before result and by child session after, keeping description and navigation", () => {
    const task = taskTool();
    const started = systemMessage("fact-started", executionFact({
      tool_call_id: "call-task-1",
      status: "started",
    }));
    // Fact arrives before the running task row.
    const reversed = buildReplyTurns({
      messages: [started, assistantMessage({ msgId: "task-live", msgContent: "", toolCalls: [task] })],
    });
    const running = reversed.find((turn): turn is ReplyAssistantTurn => turn.role === "assistant")!;
    const runningTask = projectToolActivity(running.tools?.[0] ?? {}, "fallback");
    expect(runningTask).toMatchObject({
      title: "计算 2+2",
      status: "running",
      resource: { kind: "session", sessionId: "child-1", label: "worker" },
    });
    expect(running.processSegments[0]?.parts?.map((part) => part.type)).toEqual(["tool"]);
    expect(JSON.stringify(running)).not.toContain("subagent.execution");

    // Old history task result: only XML inside content[0].text carries session_id.
    const oldTask = taskTool({
      toolCallId: "call-old",
      toolCallStatus: 2,
      toolCallArgs: JSON.stringify({ description: "旧历史子任务", agent_name: "worker" }),
      toolCallResultData: JSON.stringify({
        content: [{
          type: "text",
          text: '<task_error task_id="task-old" session_id="child-old">boom</task_error>',
        }],
      }),
    });
    expect(projectToolActivity(oldTask, "fallback")).toMatchObject({
      title: "旧历史子任务",
      resource: { kind: "session", sessionId: "child-old", label: "worker" },
    });
    const oldFailed = buildReplyTurns({
      messages: [
        assistantMessage({ msgId: "old-task", toolCalls: [oldTask] }),
        systemMessage("old-fact", executionFact({
          child_session_id: "child-old",
          status: "failed",
        })),
      ],
    });
    const oldTurn = oldFailed.find((turn): turn is ReplyAssistantTurn => turn.role === "assistant")!;
    const oldActivity = projectToolActivity(oldTurn.tools?.[0] ?? {}, "fallback");
    expect(oldActivity).toMatchObject({
      title: "旧历史子任务",
      status: "error",
      resource: { kind: "session", sessionId: "child-old", label: "worker" },
    });
  });

  it("matches multiple children by stable identity and reflects abort without bleeding across rows", () => {
    const taskA = taskTool({
      toolCallId: "call-a",
      toolCallArgs: JSON.stringify({ description: "任务甲", agent_name: "worker" }),
      toolCallResultData: JSON.stringify({
        content: [{ type: "text", text: '<task_result task_id="task-a" session_id="child-a">done</task_result>' }],
      }),
    });
    const taskB = taskTool({
      toolCallId: "call-b",
      toolCallArgs: JSON.stringify({ description: "任务乙", agent_name: "worker" }),
      toolCallResultData: JSON.stringify({
        content: [{ type: "text", text: '<task_result task_id="task-b" session_id="child-b">done</task_result>' }],
      }),
    });
    const turns = buildReplyTurns({
      messages: [
        assistantMessage({ msgId: "two-tasks", toolCalls: [taskA, taskB] }),
        systemMessage("fact-a", executionFact({
          child_session_id: "child-a",
          tool_call_id: "call-a",
          status: "started",
        })),
        systemMessage("fact-b", executionFact({
          child_session_id: "child-b",
          status: "aborted",
        })),
      ],
    });
    const turn = turns.find((item): item is ReplyAssistantTurn => item.role === "assistant")!;
    const [first, second] = (turn.tools ?? []).map((tool) => projectToolActivity(tool, "fallback"));
    expect(first).toMatchObject({
      title: "任务甲",
      status: "running",
      resource: { kind: "session", sessionId: "child-a", label: "worker" },
    });
    expect(second).toMatchObject({
      title: "任务乙",
      status: "cancelled",
      resource: { kind: "session", sessionId: "child-b", label: "worker" },
    });
  });

  it("ignores recovery markers and merges live typed frames without a JSON bubble", () => {
    const task = taskTool();
    const recovery = systemMessage("live-recovery", {
      eventType: "subagent.execution.recovery",
      fact: executionFact({
        child_session_id: "child-1",
        tool_call_id: "call-task-1",
        status: "failed",
      }),
    });
    let state = reduceReplyStreamFrame(initialReplyStreamState, {
      dataJson: JSON.stringify({
        type: 2,
        agent_message: {
          msg_id: "live-task",
          msg_content: "",
          tool_calls: [task],
        },
      }),
    });
    state = reduceReplyStreamFrame(state, {
      dataJson: JSON.stringify({
        type: 2,
        agent_message: {
          msg_id: "live-recovery",
          msg_type: 3,
          source: "subagent-lifecycle",
          msg_content: recovery.msgContent,
        },
      }),
    });
    let layout = projectReplyLayout({
      sessionId: "session-1",
      visiblePage: {},
      records: state.records,
      phase: "streaming",
      loading: false,
    });
    let liveTurn = layout.turns.find((item): item is ReplyAssistantTurn => item.role === "assistant")!;
    expect(projectToolActivity(liveTurn.tools?.[0] ?? {}, "fallback").status).toBe("running");
    expect(JSON.stringify(layout.turns)).not.toContain("subagent.execution");

    state = reduceReplyStreamFrame(state, {
      dataJson: JSON.stringify({
        type: 2,
        agent_message: {
          msg_id: "live-aborted",
          msg_type: 3,
          msg_content: JSON.stringify(executionFact({
            child_session_id: "child-1",
            tool_call_id: "call-task-1",
            status: "aborted",
          })),
        },
      }),
    });
    layout = projectReplyLayout({
      sessionId: "session-1",
      visiblePage: {},
      records: state.records,
      phase: "streaming",
      loading: false,
    });
    liveTurn = layout.turns.find((item): item is ReplyAssistantTurn => item.role === "assistant")!;
    expect(projectToolActivity(liveTurn.tools?.[0] ?? {}, "fallback")).toMatchObject({
      title: "计算 2+2",
      status: "cancelled",
      resource: { kind: "session", sessionId: "child-1", label: "worker" },
    });
  });
});
