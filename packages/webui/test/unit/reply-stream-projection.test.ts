import { describe, expect, it } from "vitest";
import { buildReplyTurns, groupReplyTranscriptItems, projectReplyProcessSegments, projectReplyQueryDurations } from "../../src/client/features/reply-stream/projection/reply-blocks.js";
import { projectReplyMessage } from "../../src/client/features/reply-stream/projection/message-blocks.js";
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
});
