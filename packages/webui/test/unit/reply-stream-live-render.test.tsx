import { describe, expect, it } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

import { WebuiSessionStoreProvider } from "../../src/client/bindings/application-context.js";
import { createWebuiSessionStore } from "../../src/client/application/session-store.js";
import { initialTurnStreamState } from "../../src/client/features/turn/contracts/turn-stream.js";
import { WebuiReplyTranscript } from "../../src/client/features/reply-stream/ui/ReplyTranscript.public.js";
import {
  projectReplyReveal,
  ReplyRevealText,
} from "../../src/client/features/reply-stream/ui/ReplyStreamMarkdown.js";
import { MarkdownStreamingText } from "../../src/client/features/markdown/ui/MarkdownDocument.public.js";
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

describe("live reply ranges", () => {
  it("retains unfinished runs across appends and settles corrections without replay", () => {
    const first = projectReplyReveal("", "新😀字", [], 0);
    expect(first.map(({ start, end, startedAt }) => [start, end, startedAt])).toEqual([[0, 1, 0], [1, 3, 22], [3, 4, 44]]);
    const next = projectReplyReveal("新😀字", "新😀字。", first, 90);
    expect(next.slice(0, first.length)).toEqual(first);
    expect(next.at(-1)).toMatchObject({ start: 4, end: 5 });
    expect(projectReplyReveal("新😀字。", "新😀字。", next, 800)).toEqual([]);
    expect(projectReplyReveal("新😀字。", "修正后的回复", next, 100)).toEqual([]);
    expect(projectReplyReveal("新😀字。", "新", next, 100)).toEqual([]);
  });

  it("keeps overlapping packets in reading order without building a delay queue", () => {
    const text = "按阅读顺序连续显现".repeat(5);
    const first = projectReplyReveal("", text, [], 0);
    const next = projectReplyReveal(text, text + "ijklmnop", first, 10);
    expect(next[0]).toEqual(first[0]);
    const starts = next.map((range) => range.startedAt);
    expect(new Set(starts).size).toBe(starts.length);
    expect(starts).toEqual([...starts].sort((a, b) => a - b));
    expect(starts.at(-1)).toBeLessThanOrEqual(430);
  });

  it("gives each English character its own start time", () => {
    const text = "Frame path from the top tube to the seat tube and down to the bottom bracket.";
    const runs = projectReplyReveal("", text, [], 0);
    expect(runs).toHaveLength(text.length);
    expect(new Set(runs.map((run) => run.startedAt)).size).toBe(text.length);
  });

  it("bounds bursts and keeps grapheme clusters together", () => {
    const text = "👩‍💻".repeat(109);
    const runs = projectReplyReveal("", text, [], 0);
    expect(runs).toHaveLength(109);
    expect(runs.at(-1)?.end).toBe(text.length);
    expect(runs.map((r) => text.slice(r.start, r.end)).join("")).toBe(text);
    expect(runs.every(({ start }) => start % "👩‍💻".length === 0)).toBe(true);
    let live = runs;
    let before = text;
    for (let i = 0; i < 50; i++) {
      live = projectReplyReveal(before, before + "1234", live, i);
      before += "1234";
    }
    expect(live).toHaveLength(256);
    expect(live.at(-1)?.end).toBe(before.length);
  });

  it("renders revealed runs as markers and keeps overflow text intact", () => {
    const overflow = renderToStaticMarkup(
      createElement(ReplyRevealText, { textKey: "e", text: "full text visible", active: true }),
    );
    expect(overflow).toContain("full text visible");
    expect(overflow).not.toContain("data-webui-reply-run");

    const partial = renderToStaticMarkup(
      createElement(MarkdownStreamingText, {
        text: "abcdefghij",
        ranges: [
          { start: 0, end: 4, startedAt: 0 },
          { start: 4, end: 10, startedAt: 1 },
        ],
      }),
    );
    expect(partial).toContain('data-webui-reply-reveal="0"');
    expect(partial).toContain('data-webui-reply-reveal="1"');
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

  it("anchors one retry under the last answer before a queued send", () => {
    const html = renderTranscript({
      stream: { ...initialTurnStreamState, phase: "idle" },
      reply: { records: [] },
      transcript: {
        generation: 0, page: {}, loading: false,
        retainedMessages: [{ id: "last-answer", answer: "retained", thinking: "" }],
        queueSends: [{ itemId: "queued", content: "next", phase: "pending" }],
        synchronization: { phase: "failed", error: "stale history" },
      },
    });
    expect(html.match(/重试同步/gu)).toHaveLength(1);
    expect(html).toMatch(/data-message-id="last-answer"[\s\S]*data-webui-sync-turn="last-answer"[\s\S]*data-webui-pending-queue-item="queued"/u);
  });
});
