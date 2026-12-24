import { describe, expect, it } from "vitest";
import type { WebuiClientMessage, WebuiQueryCollapseView } from "../../src/client/features/transcript/contracts/message-view.js";
import type { ReplyAssistantTurn } from "../../src/client/features/reply-stream/contracts/reply-model.js";
import type { ReplyObservedRecord } from "../../src/client/features/reply-stream/contracts/reply-stream.js";
import type { TurnStreamPhase } from "../../src/client/features/turn/contracts/turn-stream.js";
import { projectReplyLayout, type ReplyLayout } from "../../src/client/features/reply-stream/projection/reply-layout.js";
import { projectReplyMessage } from "../../src/client/features/reply-stream/projection/message-blocks.js";
import { projectReplyProcessSegments } from "../../src/client/features/reply-stream/projection/reply-blocks.js";

function layoutFor(
  messages: readonly WebuiClientMessage[],
  records: readonly ReplyObservedRecord[] = [],
  options: {
    readonly sessionId?: string;
    readonly phase?: TurnStreamPhase;
    readonly processingStartedAtMs?: number;
    readonly queryCollapseViews?: readonly WebuiQueryCollapseView[];
  } = {},
): ReplyLayout {
  return projectReplyLayout({
    sessionId: options.sessionId ?? "sess",
    visiblePage: {
      messages,
      ...(options.queryCollapseViews ? { queryCollapseViews: options.queryCollapseViews } : {}),
    },
    records,
    phase: options.phase ?? "done",
    ...(options.processingStartedAtMs !== undefined
      ? { processingStartedAtMs: options.processingStartedAtMs }
      : {}),
    loading: false,
  });
}

function assistantTurn(layout: ReplyLayout): ReplyAssistantTurn {
  const turn = layout.turns.find((item): item is ReplyAssistantTurn => item.role === "assistant");
  if (!turn) throw new Error("Expected an assistant reply turn");
  return turn;
}

function historicalTurn(message: WebuiClientMessage, sessionId: string): ReplyAssistantTurn {
  return assistantTurn(layoutFor([message], [], { sessionId }));
}

// The same production projection covers history and live content.

// ── historical fixture ────────────────────────────────────────────────

describe("final transcript render groups", () => {
  it("keeps settled render views stable while replacing only the changing reply", () => {
    const visiblePage: readonly WebuiClientMessage[] = [
      { msgId: "history-user", role: "user", msgContent: "Previous question" },
      { msgId: "history-reply", role: "assistant", msgContent: "Previous answer" },
    ];
    const user: ReplyObservedRecord = { id: "msg-user-current", role: "user", answer: "Current question", thinking: "" };
    const project = (answer: string) => projectReplyLayout({
      sessionId: "S",
      visiblePage: { messages: visiblePage },
      records: [user, { id: "current-reply", answer, thinking: "" }],
      phase: "streaming",
      processingStartedAtMs: 10,
      loading: false,
    });
    const before = project("first chunk");
    const after = project("first chunk and second chunk");
    const findTurn = (layout: ReplyLayout, id: string) => layout.turns.find((turn) => turn.id === id);
    expect(findTurn(after, "history-reply")).toBe(findTurn(before, "history-reply"));
    const historical = findTurn(after, "history-reply");
    expect(historical?.role === "assistant" ? historical.answers.map((answer) => answer.text) : []).toEqual([
      "Previous answer",
    ]);
    const active = findTurn(after, "current-reply");
    expect(active?.role === "assistant" ? active.answers.map((answer) => answer.text) : []).toEqual([
      "first chunk and second chunk",
    ]);
    expect(after.liveByTurnId.get("current-reply")?.streaming).toBe(true);
  });
});

const HISTORICAL_USER: WebuiClientMessage & { streaming?: never } = {
  msgId: "msg-hist-user-1",
  turnId: "turn-1",
  timestamp: 1700000000000,
  role: "user",
  msgContent: "draft the release notes",
  source: "thread-goal",
  usage: {
    request_duration_ms: 1200,
    output_tokens: 80,
  },
};

const HISTORICAL_ASSISTANT: WebuiClientMessage = {
  msgId: "msg-hist-asst-1",
  turnId: "turn-1",
  timestamp: 1700000001500,
  role: "assistant",
  msgContent: "Here is a draft:\n\n## v1.0\n- new session composer",
  thinkingContent: "let me list the bullet points",
  thinkingDurationMs: 850,
  toolCalls: [
    { id: "tc-1", name: "file.read", args: { path: "/notes" } },
  ],
  attachments: [
    {
      id: "att-1",
      type: "file",
      file_name: "notes.md",
      preview_url: "file:///notes.md",
    },
  ],
  usage: {
    request_duration_ms: 1500,
    output_tokens: 240,
  },
  actions: { fork: true, rewind: true, edit: false },
  fileChanges: [
    {
      file: "CHANGELOG.md",
      additions: 1,
      deletions: 1,
      status: "modified",
    },
  ],
};

describe("live transcript timeline merge", () => {
  it("drops malformed history rows before indexing message identities", () => {
    const layout = layoutFor(
      [null, { role: "user", msgContent: "missing identity" }, { msgId: "valid", role: "user" }] as unknown as WebuiClientMessage[],
    );

    expect(layout.messages).toEqual([{ msgId: "valid", role: "user" }]);
  });

  it("inserts a streamed assistant turn before a later queued user already present in history", () => {
    const layout = layoutFor(
      [
        { msgId: "user-1", role: "user", msgContent: "first" },
        { msgId: "user-2", role: "user", msgContent: "second" },
      ],
      [
        { id: "user-1", role: "user", answer: "first", thinking: "" },
        { id: "assistant-1", answer: "replying to first", thinking: "thinking" },
        { id: "user-2", role: "user", answer: "second", thinking: "" },
      ],
      { phase: "streaming" },
    );

    expect(layout.messages.map((message) => message.msgId)).toEqual([
      "user-1",
      "assistant-1",
      "user-2",
    ]);
    expect(layout.messages.map((message) => message.msgContent)).toEqual([
      "first",
      "replying to first",
      "second",
    ]);
  });

  it("updates matching history identities in place without adding a second row", () => {
    const layout = layoutFor(
      [{ msgId: "user-1", role: "user", msgContent: "old" }],
      [{ id: "user-1", role: "user", answer: "live", thinking: "" }],
      { phase: "streaming" },
    );

    expect(layout.messages).toHaveLength(1);
    expect(layout.messages[0]?.msgContent).toBe("live");
  });

  it("does not render an event projection beside the persisted goal entry it represents", () => {
    const layout = layoutFor(
      [{
        msgId: "goal-entry-message",
        role: "user",
        msgContent: "Keep this goal active.",
        kind: "goal",
      }],
      [{
        id: "thread-goal-goal-1",
        role: "user",
        answer: "Keep this goal active.",
        thinking: "",
        isGoal: true,
      }],
      { phase: "streaming" },
    );

    expect(layout.messages).toHaveLength(1);
    expect(layout.messages[0]?.msgId).toBe("goal-entry-message");
  });

  it("prefers a matching live goal entry regardless of event order", () => {
    const goalEntry: ReplyObservedRecord = {
      id: "live-goal-entry",
      role: "user",
      answer: "Keep this goal active.",
      thinking: "",
      isGoal: true,
    };
    const eventProjection: ReplyObservedRecord = {
      id: "thread-goal-goal-1",
      role: "user",
      answer: "Keep this goal active.",
      thinking: "",
      isGoal: true,
    };

    for (const records of [
      [eventProjection, goalEntry],
      [goalEntry, eventProjection],
    ]) {
      const layout = layoutFor([], records, { phase: "streaming" });
      expect(layout.messages.map((message) => message.msgId)).toEqual(["live-goal-entry"]);
    }
  });

  it("keeps a settled stream message until an explicit replacement clears the reply slice", () => {
    const messages: readonly WebuiClientMessage[] = [{ msgId: "user-1", role: "user", msgContent: "kept" }];
    const live: readonly ReplyObservedRecord[] = [
      { id: "user-1", role: "user", answer: "kept", thinking: "" },
      { id: "assistant-1", answer: "rewound", thinking: "" },
    ];
    const settled = layoutFor(messages, live);
    expect(settled.messages.map((message) => message.msgId)).toEqual(["user-1", "assistant-1"]);

    const replaced = projectReplyLayout({
      sessionId: "S",
      visiblePage: { messages },
      records: [],
      retainedMessages: [],
      phase: "done",
      loading: false,
    });
    expect(replaced.messages.map((message) => message.msgId)).toEqual(["user-1"]);
  });
});

// ── leaf renderer contracts (typing + shape) ─────────────────────────

describe("leaf renderer contracts — the historical and live fixtures cover the renderer surface", () => {
  it("preserves user identity, goal origin and timestamp in the final history and live render views", () => {
    const historical = layoutFor([HISTORICAL_USER], [], { sessionId: "S" }).turns[0];
    const streamed = layoutFor([], [{
      id: "msg-live-user",
      role: "user",
      answer: "draft the release notes",
      thinking: "",
      timestamp: 1700000000000,
      isGoal: true,
    }], { sessionId: "S", phase: "streaming" }).turns[0];
    for (const view of [historical, streamed]) expect(view).toMatchObject({
      role: "user",
      sessionId: "S",
      userText: "draft the release notes",
      timestamp: 1700000000000,
      isGoal: true,
    });
    expect(historical?.messageId).toBe("msg-hist-user-1");
    expect(streamed?.messageId).toBe("msg-live-user");
  });
  it("projects historical delegation and activity rows from the persisted raw message", () => {
    const items = projectReplyMessage({
      msgId: "history-activity",
      role: "assistant",
      rawJson: JSON.stringify({
        parts: [
          { id: "think", type: "thinking", content: "Reasoning" },
          { id: "delegate", type: "delegation", message: { fromAgent: "main", toAgent: "child", content: "Review" } },
          { id: "tool", type: "tool_call", tool_call: { name: "bash", status: "done" } },
          { id: "answer", type: "text", content: "Final" },
        ],
      }),
    });
    expect(items.map((item) => item.kind)).toEqual(["thinking", "activity", "tool", "assistant"]);
    const segments = projectReplyProcessSegments(items);
    expect(segments[0]?.parts?.map((part) => part.type)).toEqual(["thinking", "delegation", "tool", "text"]);
    expect(segments[0]?.parts?.[1]).toMatchObject({ type: "delegation", message: { toAgent: "child" } });
  });

  it("projects the same activity order from live agent_message parts", () => {
    const layout = layoutFor([], [{
      id: "live-activity",
      answer: "Final",
      thinking: "",
      parts: [
        { id: "think", type: "thinking", content: "Reasoning" },
        { id: "delegate", type: "delegation", message: { fromAgent: "main", toAgent: "child", content: "Review" } },
        { id: "tool", type: "tool_call", tool_call: { name: "bash", status: "running" } },
        { id: "answer", type: "text", content: "Final" },
      ],
    }], { phase: "streaming" });
    const view = assistantTurn(layout);
    expect(view.processSegments[0]?.parts?.map((part) => part.type)).toEqual(["thinking", "delegation", "tool", "text"]);
  });
});

// ── direct adapter execution (six categories) ─────────────────────────

describe("historicalView — direct execution on the six content categories", () => {
  // Build a fresh fixture for each category. The adapter runs and the
  // asserted field on the returned view must reflect the input — six
  // distinct input → output pinpoints. Mutation: deleting the
  // corresponding adapter branch flips the matching assertion to red.

  it("category 1 — diff: `initialDiff` is the most recent per-item diff or the message-level fallback", () => {
    const withItemDiff: WebuiClientMessage = {
      ...HISTORICAL_ASSISTANT,
      // Two diffs; the message-level fallback reader picks the last one
      // when no per-item diff is set (since `projectReplyMessage` does
      // not produce items with a `diff` field — see message-blocks.ts).
      fileChanges: [
        { file: "a", additions: 1, deletions: 0, status: "modified" },
        { file: "b", additions: 1, deletions: 1, status: "modified" },
      ],
    };
    const view = historicalTurn(withItemDiff, "sess");
    expect(view.initialDiff).toBeDefined();
    expect(view.initialDiff?.fileChanges?.[1]?.file).toBe("b");

    const noFileChanges: WebuiClientMessage = {
      ...HISTORICAL_ASSISTANT,
      fileChanges: undefined,
    };
    const fallbackView = historicalTurn(noFileChanges, "sess");
    expect(fallbackView.initialDiff).toBeUndefined();
  });

  it("category 2 — attachments: passthrough through projectReplyMessageAttachments", () => {
    const view = historicalTurn(HISTORICAL_ASSISTANT, "sess");
    expect(view.attachments?.[0]?.file_name).toBe("notes.md");
    expect(view.attachments?.[0]?.preview_url).toBe("file:///notes.md");

    const noAttachments: WebuiClientMessage = {
      ...HISTORICAL_ASSISTANT,
      attachments: undefined,
    };
    const emptyView = historicalTurn(noAttachments, "sess");
    expect(emptyView.attachments).toBeUndefined();
  });

  it("category 3 — thinking + durationMs: joined from thinking parts", () => {
    const view = historicalTurn(HISTORICAL_ASSISTANT, "sess");
    expect(view.thinking).toBe("let me list the bullet points");
    expect(view.thinkingDurationMs).toBe(850);
  });

  it("category 4 — tools: flatMap of every tool-item's `tools` array", () => {
    const view = historicalTurn(HISTORICAL_ASSISTANT, "sess");
    expect(view.tools).toEqual([
      { id: "tc-1", name: "file.read", args: { path: "/notes" } },
    ]);

    // Pin: if `tools` were never returned (the audit's mutation
    // hypothesis), `view.tools` would be `undefined` and this
    // assertion would fail. The audit reproduces the same deletion in
    // the adapter and the test would go red — this is the "direct
    // execution" pin the field tables alone could not provide.
    expect(view.tools).not.toBeUndefined();

    const noToolCalls: WebuiClientMessage = {
      ...HISTORICAL_ASSISTANT,
      toolCalls: undefined,
    };
    const noToolsView = historicalTurn(noToolCalls, "sess");
    expect(noToolsView.tools).toBeUndefined();
  });

  it("category 5 — actions: forwarded from the first projected item", () => {
    const view = historicalTurn(HISTORICAL_ASSISTANT, "sess");
    expect(view.actions).toEqual({
      fork: true,
      rewind: true,
      edit: false,
    });

    const noActions: WebuiClientMessage = {
      ...HISTORICAL_ASSISTANT,
      actions: undefined,
    };
    const emptyView = historicalTurn(noActions, "sess");
    expect(emptyView.actions).toBeUndefined();
  });

  it("category 6 — streaming placeholder: NEVER returned on historical view", () => {
    // The historical projection never carries live execution facts: no
    // live entry for any settled turn and the layout is not turn-live.
    const layout = layoutFor([HISTORICAL_ASSISTANT], [], { sessionId: "sess" });
    const view = assistantTurn(layout);
    expect(view.role).toBe("assistant");
    expect(layout.turnLive).toBe(false);
    expect(layout.liveByTurnId.size).toBe(0);
  });
});

describe("single message normalization", () => {
  it("projects each message once and reuses the cached items", () => {
    const first = projectReplyMessage(HISTORICAL_ASSISTANT);
    const second = projectReplyMessage(HISTORICAL_ASSISTANT);
    expect(second).toBe(first);
    expect(historicalTurn(HISTORICAL_ASSISTANT, "sess")).toMatchObject({
      thinking: "let me list the bullet points",
      tools: [{ id: "tc-1", name: "file.read", args: { path: "/notes" } }],
      attachments: [{ id: "att-1", file_name: "notes.md" }],
    });
  });
});

describe("liveView — direct execution on the six content categories", () => {
  const ASSISTANT_FRAMES: readonly ReplyObservedRecord[] = [
    {
      id: "live-asst-1",
      answer: "",
      thinking: "first reasoning",
      toolCalls: [{ id: "t1", name: "search.query" }],
    },
    {
      id: "live-asst-2",
      answer: "The answer is",
      thinking: "second reasoning",
      toolCalls: [{ id: "t2", name: "compute" }],
      usage: { request_duration_ms: 800, output_tokens: 30 },
    },
    {
      id: "live-asst-3",
      answer: "ready",
      thinking: "",
      usage: { request_duration_ms: 250, output_tokens: 12 },
    },
  ];

  const liveView = (records: readonly ReplyObservedRecord[] = ASSISTANT_FRAMES, options: {
    readonly streaming?: boolean;
    readonly processingStartedAtMs?: number;
  } = {}) => {
    const layout = layoutFor([], records, {
      sessionId: "sess",
      phase: options.streaming === false ? "waiting" : "streaming",
      ...(options.processingStartedAtMs !== undefined
        ? { processingStartedAtMs: options.processingStartedAtMs }
        : {}),
    });
    const turn = assistantTurn(layout);
    return { layout, turn, live: layout.liveByTurnId.get(turn.id) };
  };

  it("category 1 — diff: never returned on live view (no item carries it)", () => {
    const { turn, live } = liveView();
    expect(turn.initialDiff).toBeUndefined();
    expect(live).toBeDefined();
  });

  it("category 2 — attachments: never returned on live view", () => {
    const { turn, live } = liveView();
    expect(turn.attachments).toBeUndefined();
    expect(live).toBeDefined();
  });

  it("category 3 — thinking: joined, dropping empty-trim entries", () => {
    const { turn } = liveView();
    // Frames 1 and 2 have non-empty thinking; frame 3 has empty. The
    // adapter joins with "\n\n" between non-empty entries.
    expect(turn.thinking).toBe("first reasoning\n\nsecond reasoning");
  });

  it("category 4 — tools: flatMap across all assistant frames", () => {
    const { turn } = liveView();
    expect(turn.tools).toEqual([
      { id: "t1", name: "search.query" },
      { id: "t2", name: "compute" },
    ]);
  });

  it("category 5 — actions: never on live view (no wire field carries them)", () => {
    const { turn, live } = liveView();
    expect(turn.actions).toBeUndefined();
    expect(live).toBeDefined();
  });

  it("category 6 — streaming placeholder: live facts mirror the stream phase and processing start", () => {
    const { turn, live } = liveView(ASSISTANT_FRAMES, {
      streaming: true,
      processingStartedAtMs: 1700,
    });
    expect(live?.streaming).toBe(true);
    expect(live?.processingStartedAtMs).toBe(1700);

    // Usage sums across the two frames that carry it.
    expect(turn.totalRequestDurationMs).toBe(1050);
    expect(turn.totalOutputTokens).toBe(42);
  });
});

describe("live turn activity fallback ownership", () => {
  const TEXT_PART = { id: "text-part", type: "text", content: "Assembling the result." };
  const THINKING_PART = { id: "thinking-part", type: "thinking", content: "Checking the running program." };
  const RUN_PART = {
    id: "run-part",
    type: "tool_call",
    tool_call: {
      tool_call_name: "run_code",
      tool_call_id: "outer-1",
      tool_call_status: 1,
      tool_call_args: JSON.stringify({ description: "watch overlap" }),
    },
  };
  const projectLive = (
    records: readonly ReplyObservedRecord[],
    phase: TurnStreamPhase = "streaming",
  ) => layoutFor([], records, { sessionId: "S", phase, processingStartedAtMs: 1_000 });
  const partsMessage = (parts: readonly Record<string, unknown>[]): ReplyObservedRecord => ({
    id: "live-parts-message",
    answer: "",
    thinking: "",
    parts,
    timestamp: 1,
  });
  const activeRow = (layout: ReplyLayout): boolean =>
    layout.turns.some((turn) => {
      const live = layout.liveByTurnId.get(turn.id);
      if (!live || turn.role !== "assistant") return false;
      return (live.streaming === true && Boolean(turn.thinking?.trim())) ||
        live.ptcProgramRunning === true;
    });

  it("lets the assistant row own the single loader for code-only parts", () => {
    const layout = projectLive([partsMessage([TEXT_PART, RUN_PART])]);
    expect(activeRow(layout)).toBe(true);
    expect(layout.showThinking).toBe(false);
    const turn = assistantTurn(layout);
    const live = layout.liveByTurnId.get(turn.id);
    expect(live).toMatchObject({ streaming: true, ptcProgramRunning: true });
  });

  it("lets the assistant row own the single loader for reasoning-only parts", () => {
    const layout = projectLive([partsMessage([THINKING_PART, TEXT_PART])]);
    expect(activeRow(layout)).toBe(true);
    expect(layout.showThinking).toBe(false);
    const turn = assistantTurn(layout);
    const live = layout.liveByTurnId.get(turn.id);
    expect(turn.thinking).toBe("Checking the running program.");
    expect(live?.streaming).toBe(true);
    expect(live?.ptcProgramRunning).toBeUndefined();
  });

  it("lets the assistant row own the single loader when reasoning and code overlap", () => {
    const layout = projectLive([partsMessage([THINKING_PART, TEXT_PART, RUN_PART])]);
    expect(activeRow(layout)).toBe(true);
    expect(layout.showThinking).toBe(false);
    const turn = assistantTurn(layout);
    const live = layout.liveByTurnId.get(turn.id);
    expect(turn.thinking).toBe("Checking the running program.");
    expect(live).toMatchObject({ streaming: true, ptcProgramRunning: true });
  });

  it("keeps the transcript fallback when streaming text has no reasoning or running code", () => {
    const layout = projectLive([partsMessage([TEXT_PART])]);
    expect(activeRow(layout)).toBe(false);
    expect(layout.showThinking).toBe(true);
  });

  it("keeps the first-frame waiting fallback before any assistant message arrives", () => {
    const layout = projectLive(
      [{ id: "msg-user-waiting", role: "user", answer: "Waiting question", thinking: "" }],
      "waiting",
    );
    expect(activeRow(layout)).toBe(false);
    expect(layout.showThinking).toBe(true);
    expect(layout.showAfterQuery).toBe(true);
  });

  it("hands a goal continuation bubble back to the transcript fallback", () => {
    const layout = projectLive([
      { id: "a-round-1", answer: "", thinking: "First reasoning", timestamp: 1 },
      { id: "msg-user-goal-continuation-1", role: "user", answer: "Continue the goal", thinking: "", timestamp: 2 },
    ]);
    expect(activeRow(layout)).toBe(false);
    expect(layout.showThinking).toBe(true);
  });

  it("clears both the assistant row and fallback once the turn ends or is interrupted", () => {
    for (const phase of ["done", "refused"] as const) {
      const layout = projectLive(
        [partsMessage([THINKING_PART, TEXT_PART, RUN_PART])],
        phase,
      );
      expect(activeRow(layout), phase).toBe(false);
      expect(layout.showThinking, phase).toBe(false);
      expect(layout.showAfterQuery, phase).toBe(false);
    }
  });
});

describe("groupReplyTranscriptItems — persisted query duration", () => {
  it("uses the persisted query elapsed time when per-message request usage is absent", () => {
    const messageId = "goal-reply";
    const layout = layoutFor(
      [{
        msgId: messageId,
        role: "assistant",
        turnId: "turn-final",
        queryKey: "goal:goal-1:turn:turn-root",
        timestamp: 1_790_224_743_333,
        parts: [{ id: "answer", type: "text", content: "Goal completed" }],
      }],
      [],
      {
        queryCollapseViews: [{
          queryKey: "goal:goal-1:turn:turn-root",
          currentTurnId: "turn-final",
          processingStartedAtMs: 1_790_224_724_874,
          processingFinishedAtMs: 1_790_224_743_471,
        }],
      },
    );
    expect(layout.turns).toHaveLength(1);
    const turn = layout.turns[0];
    expect(turn?.role === "assistant" ? turn.totalRequestDurationMs : undefined).toBe(18_597);
  });
});

describe("the process-block gate", () => {
  // Whether a turn shows its process disclosure at all. This predicate had no
  // coverage: inverting it left all 2131 tests green, so it is pinned here.
  // Only a part that is not plain text earns a block — a reply that is prose
  // and nothing else renders as a reply, not as an archived process.
  const textOnlyItem = () =>
    projectReplyMessage({
      msgId: "history-text-only",
      role: "assistant",
      rawJson: JSON.stringify({
        parts: [{ id: "answer", type: "text", content: "Final" }],
      }),
    });

  const toolItem = () =>
    projectReplyMessage({
      msgId: "history-tool",
      role: "assistant",
      rawJson: JSON.stringify({
        parts: [
          { id: "tool", type: "tool_call", tool_call: { name: "bash", status: "done" } },
        ],
      }),
    });

  it("keeps the segments when the activity is not all text", () => {
    expect(projectReplyProcessSegments(toolItem())).toHaveLength(1);
  });

  it("returns nothing when the activity is text only", () => {
    expect(projectReplyProcessSegments(textOnlyItem())).toEqual([]);
  });

  it("applies the same gate to the live turn view", () => {
    const live = (parts: readonly Record<string, unknown>[]) =>
      assistantTurn(layoutFor(
        [],
        [{ id: "live", answer: "Final", thinking: "", parts }],
        { phase: "streaming" },
      ));

    expect(
      live([{ id: "answer", type: "text", content: "Final" }]).processSegments,
    ).toEqual([]);
    expect(
      live([
        { id: "tool", type: "tool_call", tool_call: { name: "bash", status: "running" } },
        { id: "answer", type: "text", content: "Final" },
      ]).processSegments?.[0]?.parts?.map((part) => part.type),
    ).toEqual(["tool", "text"]);
  });
});
