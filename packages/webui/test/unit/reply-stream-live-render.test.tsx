import { describe, expect, it } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

import { WebuiSessionStoreProvider } from "../../src/client/bindings/application-context.js";
import { createWebuiSessionStore } from "../../src/client/application/session-store.js";
import { initialTurnStreamState } from "../../src/client/features/turn/contracts/turn-stream.js";
import { WebuiReplyTranscript } from "../../src/client/features/reply-stream/ui/ReplyTranscript.public.js";
import {
  createReplyRevealAllocator,
  ReplyRevealText,
} from "../../src/client/features/reply-stream/ui/ReplyStreamMarkdown.js";
import type { WebuiApplicationSessionState } from "../../src/client/application/state.js";

function renderTranscript(overrides: Partial<WebuiApplicationSessionState>, props: Record<string, unknown> = {}) {
  const store = createWebuiSessionStore();
  store.updateSession("s1", (current) => ({
    ...current,
    transcript: { ...current.transcript, page: {}, loading: false },
    ...overrides,
  }) as WebuiApplicationSessionState);
  return renderToStaticMarkup(
    createElement(WebuiSessionStoreProvider, {
      store,
      children: createElement(WebuiReplyTranscript, { sessionId: "s1", ...props }),
    }),
  );
}

describe("reply reveal allocator", () => {
  it("reveals each frame in bounded runs and never splits a surrogate pair", () => {
    const allocator = createReplyRevealAllocator();
    expect(allocator.report("k1", "x".repeat(20), true)).toEqual([
      { start: 0, end: 20, slot: 0 },
    ]);
    allocator.commit();

    expect(allocator.report("k1", "x".repeat(30), true)).toEqual([
      { start: 20, end: 30, slot: 0 },
    ]);
    allocator.commit();

    const emoji = "😀".repeat(25);
    expect(allocator.report("k2", emoji, true)).toEqual([
      { start: 0, end: 48, slot: 0 },
      { start: 48, end: 50, slot: 1 },
    ]);
    allocator.commit();

    // Inactive content (settled, interrupted, reduced motion) records its length
    // without markers, so a later live frame starts after the shown text.
    expect(allocator.report("k3", "x".repeat(10), false)).toEqual([]);
    allocator.commit();
    expect(allocator.report("k3", "x".repeat(12), true)).toEqual([
      { start: 10, end: 12, slot: 0 },
    ]);
  });

  it("caps one frame at four runs across keys and commits overflow as settled text", () => {
    const allocator = createReplyRevealAllocator();
    const slots = ["k1", "k2", "k3", "k4", "k5"].map((key) => {
      const ranges = allocator.report(key, "abcdefghij", true);
      return ranges.map((range) => range.slot);
    });
    expect(slots).toEqual([[0], [1], [2], [3], []]);

    allocator.commit();
    // Over-budget text is committed as shown; only later growth is revealed.
    expect(allocator.report("k5", "abcdefghij", true)).toEqual([]);
    allocator.commit();
    expect(allocator.report("k5", "abcdefghijX", true)).toEqual([
      { start: 10, end: 11, slot: 0 },
    ]);
  });

  it("is idempotent within one frame and skips replay for text present on mount", () => {
    const allocator = createReplyRevealAllocator();
    const first = allocator.report("d", "abc", true);
    expect(allocator.report("d", "abc", true)).toEqual(first);
    allocator.commit();

    expect(allocator.report("detail", "already shown", true, { settledOnMount: true })).toEqual([]);
    allocator.commit();
    expect(allocator.report("detail", "already shown more", true)).toEqual([
      { start: 13, end: 18, slot: 0 },
    ]);
  });

  it("renders revealed runs as markers and keeps overflow text intact", () => {
    const overflow = renderToStaticMarkup(
      createElement(ReplyRevealText, { textKey: "e", text: "full text visible", active: true, ranges: [] }),
    );
    expect(overflow).toContain("full text visible");
    expect(overflow).not.toContain("data-webui-reply-run");

    const partial = renderToStaticMarkup(
      createElement(ReplyRevealText, {
        textKey: "f",
        text: "abcdefghij",
        active: true,
        ranges: [
          { start: 0, end: 4, slot: 0 },
          { start: 4, end: 10, slot: 1 },
        ],
      }),
    );
    expect(partial).toContain('data-webui-reveal="0"');
    expect(partial).toContain('data-webui-reveal="1"');
    expect(partial.replace(/<[^>]*>/gu, "")).toBe("abcdefghij");
  });
});

describe("live reply transcript render", () => {
  it("shows the live thinking row while waiting on a user turn", () => {
    const html = renderTranscript({
      stream: { ...initialTurnStreamState, phase: "waiting" },
      reply: { records: [{ id: "u1", answer: "question", thinking: "", role: "user" }] },
    });
    expect(html).toContain('data-webui-transcript="s1"');
    expect(html).toContain('data-webui-message-list="true"');
    expect(html).toContain('data-webui-live-thinking="true"');
    expect(html).toContain('data-testid="streaming-rose-loader"');
    expect(html).toContain('data-testid="message-after-query-streaming-placeholder"');
    expect(html).not.toContain('data-webui-transcript-empty="true"');
  });

  it("renders a pending queued send as a user row with its phase", () => {
    const html = renderTranscript({
      stream: { ...initialTurnStreamState, phase: "streaming" },
      reply: { records: [] },
      transcript: {
        generation: 0,
        page: {},
        loading: false,
        queueSends: [{ itemId: "q1", content: "queued message", phase: "pending" }],
      },
    });
    expect(html).toContain('data-webui-pending-queue-item="q1"');
    expect(html).toContain('data-webui-queue-send-phase="pending"');
    expect(html).toContain("queued message");
  });

  it("reports compaction progress and a synchronization failure", () => {
    const compaction = renderTranscript(
      {
        stream: { ...initialTurnStreamState, phase: "waiting" },
        reply: { records: [] },
        transcript: {
          generation: 0,
          page: {},
          loading: false,
          synchronization: { phase: "failed", error: "stale history" },
        },
      },
      { compactionRunning: true },
    );
    expect(compaction).toContain('data-webui-command-running="true"');
    expect(compaction).toContain('data-webui-transcript-synchronization="failed"');
    expect(compaction).toContain("回复内容已保留，历史记录尚未同步。");

    const summary = renderTranscript(
      {
        stream: { ...initialTurnStreamState, phase: "idle" },
        transcript: {
          generation: 0,
          page: {},
          loading: false,
          retainedMessages: [{ id: "m1", answer: "live", thinking: "" }],
          synchronization: { phase: "failed", error: "stale history" },
        },
      },
      { compactionOutput: "压缩完成\n保留 3 条" },
    );
    expect(summary).toContain('data-webui-compaction-result="true"');
    expect(summary).toContain('data-webui-command-output="true"');
    expect(summary).toContain("压缩完成 · 保留 3 条");
    expect(summary).toContain('data-webui-transcript-sync="failed"');
  });
});
