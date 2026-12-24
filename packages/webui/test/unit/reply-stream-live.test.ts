import { describe, expect, it } from "vitest";

import {
  initialReplyStreamState,
  type ReplyObservedRecord,
} from "../../src/client/features/reply-stream/contracts/reply-stream.js";
import { reduceReplyStreamFrame } from "../../src/client/features/reply-stream/projection/streaming-reply.js";
import { createReplyStreamFramePort } from "../../src/client/features/reply-stream/application/reply-settlement.public.js";
import { projectReplyLayout } from "../../src/client/features/reply-stream/projection/reply-layout.js";
import { isReplyObservedPersisted } from "../../src/client/features/reply-stream/projection/settled-reply.js";
import type { WebuiStreamFrame } from "../../src/shared/contracts/stream.js";
import type { WebuiClientMessage } from "../../src/client/features/transcript/contracts/message-view.js";

function frame(payload: unknown): WebuiStreamFrame {
  return { dataJson: typeof payload === "string" ? payload : JSON.stringify(payload) };
}

describe("reply stream frame reduction", () => {
  it("accumulates chunks and preserves accumulated content across non-chunk updates", () => {
    let state = initialReplyStreamState;
    for (const text of ["Hel", "lo ", "world"]) {
      state = reduceReplyStreamFrame(state, frame({
        type: "agent_message_chunk",
        agent_message_chunk: { msg_id: "m1", msg_content: text },
      }));
    }
    expect(state.records[0]?.answer).toBe("Hello world");

    const updated = reduceReplyStreamFrame(state, frame({
      type: "agent_message",
      agent_message: { msg_id: "m1", msg_content: "", thinking_content: "plan" },
    }));
    expect(updated.records[0]?.answer).toBe("Hello world");
    expect(updated.records[0]?.thinking).toBe("plan");
  });

  it("ignores empty payloads and foreign frames without producing new state", () => {
    const initial = initialReplyStreamState;
    expect(reduceReplyStreamFrame(initial, {})).toBe(initial);
    expect(reduceReplyStreamFrame(initial, frame("[DONE]"))).toBe(initial);
    expect(reduceReplyStreamFrame(initial, frame("{bad"))).toBe(initial);
    expect(reduceReplyStreamFrame(initial, frame({ type: 10 }))).toBe(initial);
    expect(reduceReplyStreamFrame(initial, frame({ type: "resume_overflow" }))).toBe(initial);
  });

  it("carries tool calls, parts, usage and context usage, and marks user rows", () => {
    const state = reduceReplyStreamFrame(initialReplyStreamState, frame({
      type: 2,
      agent_message: {
        messages: [
          {
            msg_id: "a1",
            msg_content: "answer",
            tool_calls: [{ name: "bash", status: "completed" }],
            parts: [{ type: "text", text: "answer" }],
            data: { usage: { total_tokens: 12 } },
            context_usage: { usedTokens: 5 },
          },
          { msg_id: "msg-user-9", msg_content: "question" },
        ],
      },
    }));
    expect(state.records.map((record) => record.id)).toEqual(["a1", "msg-user-9"]);
    expect(state.records[0]?.toolCalls).toEqual([{ name: "bash", status: "completed" }]);
    expect(state.records[0]?.parts).toEqual([{ type: "text", text: "answer" }]);
    expect(state.records[0]?.usage).toEqual({ total_tokens: 12 });
    expect(state.records[0]?.contextUsage).toEqual({ usedTokens: 5 });
    expect(state.records[1]?.role).toBe("user");
  });

  it("loses no characters across a 50-frame burst", () => {
    let state = initialReplyStreamState;
    for (let index = 0; index < 50; index += 1) {
      state = reduceReplyStreamFrame(state, frame({
        type: "agent_message_chunk",
        agent_message_chunk: { msg_id: "burst", msg_content: "a" },
      }));
    }
    expect(state.records[0]?.answer).toBe("a".repeat(50));
  });
});

describe("reply stream frame port", () => {
  it("routes accepted frames through reduceReplyStreamFrame and replaces records", () => {
    let state = initialReplyStreamState;
    const port = createReplyStreamFramePort((update) => {
      state = update(state);
    });
    port.accept(frame({
      type: "agent_message_chunk",
      agent_message_chunk: { msg_id: "m1", msg_content: "hi" },
    }));
    expect(state.records[0]?.answer).toBe("hi");

    port.replaceRecords([{ id: "seed", answer: "seeded", thinking: "" }]);
    expect(state.records.map((record) => record.id)).toEqual(["seed"]);
  });
});

describe("reply layout projection", () => {
  const base = {
    sessionId: "s1",
    loading: false,
  };

  it("merges observed records into history in place and marks interrupted turns", () => {
    const page = {
      messages: [
        { msgId: "u1", role: "user", msgContent: "q", actions: { fork: false, rewind: false, edit: false } },
        { msgId: "a1", role: "assistant", msgContent: "old" },
      ],
    };
    const records: ReplyObservedRecord[] = [
      { id: "a1", answer: "new live", thinking: "" },
      { id: "a2", answer: "second", thinking: "" },
    ];
    const layout = projectReplyLayout({
      ...base,
      visiblePage: page,
      records,
      phase: "streaming",
    });
    expect(layout.messages.map((message) => message.msgId)).toEqual(["u1", "a1", "a2"]);
    expect(layout.messages[1]?.msgContent).toBe("new live");
    const assistantLive = [...layout.liveByTurnId.values()].find((live) => live.streaming);
    expect(assistantLive?.streaming).toBe(true);

    const interrupted = projectReplyLayout({
      ...base,
      visiblePage: page,
      records,
      phase: "done",
      status: "aborted",
    });
    expect([...interrupted.liveByTurnId.values()].every((live) => live.interrupted === true)).toBe(true);
  });

  it("appends pending queued sends and drops confirmed or already-observed ones", () => {
    const layout = projectReplyLayout({
      ...base,
      visiblePage: {},
      records: [{ id: "u1", answer: "sent", thinking: "", role: "user", sourceMessageId: "q-observed" }],
      queueSends: [
        { itemId: "q1", content: "queued", phase: "pending" },
        { itemId: "q2", content: "confirmed", phase: "confirmed" },
        { itemId: "q-observed", content: "already observed", phase: "pending" },
      ],
      phase: "streaming",
    });
    const queuedTurns = layout.turns.filter((turn) => turn.role === "user");
    expect(queuedTurns.map((turn) => turn.messageId)).toEqual(["u1", "queue-intent:q1"]);
    expect(queuedTurns[1]?.queueSend?.itemId).toBe("q1");
    expect([...layout.liveByTurnId.values()].some((live) => live.streaming)).toBe(false);
  });

  it("shows the live thinking indicator only while waiting with no live activity row", () => {
    const waiting = projectReplyLayout({
      ...base,
      visiblePage: {},
      records: [{ id: "u1", answer: "q", thinking: "", role: "user" }],
      phase: "waiting",
    });
    expect(waiting.showThinking).toBe(true);
    expect(waiting.showAfterQuery).toBe(true);
    expect(waiting.showEmptyState).toBe(false);

    const streaming = projectReplyLayout({
      ...base,
      visiblePage: {},
      records: [
        { id: "u1", answer: "q", thinking: "", role: "user" },
        { id: "a1", answer: "", thinking: "reasoning" },
      ],
      phase: "streaming",
    });
    expect(streaming.showThinking).toBe(false);

    const empty = projectReplyLayout({ ...base, visiblePage: {}, records: [], phase: "idle" });
    expect(empty.showEmptyState).toBe(true);
  });
});

describe("observed reply persistence", () => {
  const durable = (message: Partial<WebuiClientMessage>): WebuiClientMessage => ({
    msgId: "a1",
    role: "assistant",
    ...message,
  });

  it("accepts a durable message whose content covers the observed text and allows a tail", () => {
    const observed: ReplyObservedRecord = { id: "a1", answer: "Hello", thinking: "" };
    expect(isReplyObservedPersisted(observed, durable({ msgContent: "Hello" }))).toBe(true);
    expect(isReplyObservedPersisted(observed, durable({ msgContent: "Hello world" }))).toBe(true);
    expect(isReplyObservedPersisted(observed, durable({ msgContent: "Hel" }))).toBe(false);
    expect(isReplyObservedPersisted(observed, durable({ msgId: "other", msgContent: "Hello" }))).toBe(false);
  });

  it("covers observed running tool state but not the reverse", () => {
    const observed: ReplyObservedRecord = {
      id: "a1",
      answer: "",
      thinking: "",
      toolCalls: [{ name: "bash", status: "running", id: "t1", input: "ls" }],
    };
    expect(isReplyObservedPersisted(observed, durable({
      toolCalls: [{ name: "bash", status: "completed", id: "t1", input: "ls", result: "ok" }],
    }))).toBe(true);

    const settled: ReplyObservedRecord = {
      id: "a1",
      answer: "",
      thinking: "",
      toolCalls: [{ name: "bash", status: "completed", id: "t1", input: "ls" }],
    };
    expect(isReplyObservedPersisted(settled, durable({
      toolCalls: [{ name: "bash", status: "running", id: "t1", input: "ls" }],
    }))).toBe(false);
  });
});
