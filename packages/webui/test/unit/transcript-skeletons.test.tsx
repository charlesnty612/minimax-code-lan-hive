// Unit tests for the Phase-6 TranscriptSkeletons transcription.

import { describe, it, expect } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

import {
  ChatSkeleton,
  GreetingSkeleton,
  SKELETON_CONTENT_MAX_WIDTH_PX,
} from "../../src/client/features/transcript/ui/TranscriptSkeletons.public.js";
import { ReplyActivityGroup, ReplyThinkingBlock } from "../../src/client/features/reply-stream/ui/ReplyProcessBlocks.js";
import { ReplyTurnProcess } from "../../src/client/features/reply-stream/ui/ReplyProcessSummary.js";
import { ReplyAssistantBody } from "../../src/client/features/reply-stream/ui/ReplyAssistantBody.js";
import { MarkdownDocument } from "../../src/client/features/markdown/ui/MarkdownDocument.public.js";
import type { ReplyAssistantTurn, ReplyProcessPart } from "../../src/client/features/reply-stream/contracts/reply-model.js";
import type { ReplyTurnLive } from "../../src/client/features/reply-stream/contracts/reply-stream.js";

function countByClass(html: string, className: string): number {
  const re = new RegExp(`class="[^"]*\\b${className}\\b`, "g");
  return html.match(re)?.length ?? 0;
}

function assistantTurn(input: {
  readonly messageId: string;
  readonly answers?: readonly string[];
  readonly thinking?: string;
  readonly thinkingDurationMs?: number;
  readonly processParts?: readonly ReplyProcessPart[];
  readonly processForceExpanded?: boolean;
}): ReplyAssistantTurn {
  const messageId = input.messageId;
  const answers = (input.answers ?? []).map((text, index) => ({
    kind: "answer" as const,
    id: `${messageId}-answer-${index}`,
    text,
  }));
  return {
    id: messageId,
    messageId,
    role: "assistant",
    messageIds: [messageId],
    answers,
    processSegments: input.processParts
      ? [{ messageId, parts: input.processParts }]
      : [],
    ...(input.thinking !== undefined ? { thinking: input.thinking } : {}),
    ...(input.thinkingDurationMs !== undefined ? { thinkingDurationMs: input.thinkingDurationMs } : {}),
    ...(input.processForceExpanded ? { processForceExpanded: true } : {}),
  };
}

function renderBody(
  turn: ReplyAssistantTurn,
  options: { readonly displayAnswers?: readonly string[]; readonly live?: ReplyTurnLive } = {},
): string {
  return renderToStaticMarkup(createElement(ReplyAssistantBody, {
    turn,
    displayAnswers: options.displayAnswers ?? turn.answers.map((answer) => answer.text),
    ...(options.live ? { live: options.live } : {}),
  }));
}

describe("TranscriptSkeletons", () => {
  it("ChatSkeleton emits its testid and a left-aligned column", () => {
    const html = renderToStaticMarkup(createElement(ChatSkeleton));
    expect(html).toContain('data-testid="chat-skeleton"');
    // The column width comes from the shared constant rather than a literal,
    // so it can be asserted against `.message-list`'s max-width elsewhere and
    // cannot drift back to a hard-coded value.
    expect(html).toContain(`max-width:${SKELETON_CONTENT_MAX_WIDTH_PX}px`);
    expect(html).not.toContain("mx-auto");
    expect(html).toContain("webui-skeleton");
    expect(html).toContain("webui-motion-loading");
  });

  it("ChatSkeleton keeps its transcript-specific loading layout", () => {
    const html = renderToStaticMarkup(createElement(ChatSkeleton));
    // The chat bubble plus eight primary rows and four secondary rows.
    expect(countByClass(html, "webui-motion-loading")).toBe(13);
    expect((html.match(/class="webui-skeleton webui-motion-loading"/g) ?? []).length).toBe(13);
  });

  it("GreetingSkeleton uses the shared bar style inside its own layout", () => {
    const html = renderToStaticMarkup(createElement(GreetingSkeleton));
    expect(html).toContain('data-testid="greeting-skeleton"');
    // The column width comes from the shared constant rather than a literal,
    // so it can be asserted against `.message-list`'s max-width elsewhere and
    // cannot drift back to a hard-coded value.
    expect(html).toContain(`max-width:${SKELETON_CONTENT_MAX_WIDTH_PX}px`);
    expect(html).toContain("mx-auto");
    expect(html).toContain("webui-skeleton webui-motion-loading");
  });

});

describe("Agent activity disclosure", () => {
  it("keeps completed thinking collapsed by default and opens only while streaming", () => {
    const completed = renderToStaticMarkup(createElement(ReplyThinkingBlock, { text: "Completed reasoning" }));
    const live = renderToStaticMarkup(createElement(ReplyThinkingBlock, { text: "Current reasoning", streaming: true }));
    // Collapsed details mount on first open, so the completed body is absent
    // from the first render while the live streaming block is open.
    expect(completed).not.toContain("Completed reasoning");
    // The shared disclosure states the state twice: the trigger says whether
    // it is open, and the body says which way it is folded.
    expect(completed).not.toContain('aria-expanded="true"');
    expect(completed).toContain('data-webui-motion-state="collapse"');
    expect(live).toContain("Current reasoning");
    expect(live).toContain('aria-expanded="true"');
    expect(live).toContain('data-webui-motion-state="expand"');
  });

  it("names the reasoning with the brain glyph", () => {
    // The reasoning block is the one place the reader is told "this is the model
    // thinking"; it carries a brain for that. Sparkles belonged to the model
    // picker, and reading it beside a fold of prose said nothing about thinking.
    const html = renderToStaticMarkup(
      createElement(ReplyThinkingBlock, { text: "Reasoning", summaryLabel: "思考过程", showDetailHeading: true }),
    );
    expect(html).toContain("tabler-icon-brain");
    expect(html).not.toContain("tabler-icon-sparkles");
  });

  it("keeps the final answer visible when the process disclosure is collapsed", () => {
    const html = renderToStaticMarkup(createElement(ReplyTurnProcess, {
      active: false,
      initiallyExpanded: false,
      children: () => <span>Tool activity</span>,
      // The final answer is the content that stays on the surface while the
      // process is folded — that is what `collapsedContent` is for.
      collapsedContent: (expanded) => !expanded
        ? <p data-testid="persistent-final-answer">Final answer</p>
        : null,
    }));
    expect(html).toContain('aria-expanded="false"');
    expect(html).toContain('data-testid="turn-process-detail"');
    // The answer is outside the folded disclosure, so it is still on the
    // surface while the activity is away.
    expect(html).toContain("Final answer");
    expect(html.indexOf("Final answer")).toBeGreaterThan(
      html.indexOf('data-testid="turn-process-detail"'),
    );
    // The activity is inside the disclosure, which mounts only once opened.
    expect(html).not.toContain("Tool activity");
    expect(html).toContain('data-webui-motion-state="collapse"');
  });

  it("preserves source order for interleaved answer text and tools while activity is expanded", () => {
    const html = renderBody(assistantTurn({
      messageId: "interleaved",
      answers: ["before tool", "after tool"],
      processForceExpanded: true,
      processParts: [
        { type: "text", text: "before tool" },
        { type: "tool", tool: { name: "read_file", status: "running", input: "README.md" } },
        { type: "text", text: "after tool" },
      ],
    }));
    const before = html.indexOf("before tool");
    const tool = html.indexOf("读取文件");
    const after = html.indexOf("after tool");
    expect(before).toBeGreaterThanOrEqual(0);
    expect(tool).toBeGreaterThan(before);
    expect(after).toBeGreaterThan(tool);
    expect((html.match(/before tool/g) ?? []).length).toBe(1);
    expect((html.match(/after tool/g) ?? []).length).toBe(1);
  });

  it("keeps the final answer beside activity without a whole-turn disclosure", () => {
    const html = renderBody(assistantTurn({
      messageId: "collapsed-interleaved",
      answers: ["before tool", "final answer"],
      processParts: [
        { type: "text", text: "before tool" },
        { type: "tool", tool: { name: "read_file", status: "done", input: "README.md" } },
        { type: "text", text: "final answer" },
      ],
    }));
    expect(html).toContain('aria-expanded="false"');
    expect(html).toContain("final answer");
    // The folded body stays mounted and hidden: the shared disclosure owns
    // both the folding and the accessibility state.
    expect(html).toContain('data-webui-motion-state="collapse"');
    expect(html).toContain('aria-hidden="true"');
    expect((html.match(/final answer/g) ?? []).length).toBe(1);
  });

  it("renders all activity row kinds in their projected order", () => {
    const html = renderBody(assistantTurn({
      messageId: "activity-view",
      answers: [],
      processParts: [
        { type: "thinking", text: "Thinking text" },
        { type: "cognitive", text: "Cognitive text" },
        { type: "compaction", text: "Context summary" },
        { type: "delegation", message: { fromAgent: "main", toAgent: "reviewer", content: "Review request" } },
        { type: "agent_joined", agent: { agentName: "reviewer", title: "Review implementation", sessionId: "child-session" } },
        { type: "agent_joined", agent: { agentName: "tester", title: "Run focused checks", sessionId: "child-session-2" } },
        { type: "tool", tool: { name: "bash", status: "done", input: "pwd" } },
        { type: "tool", tool: { name: "bash", status: "done", input: "git status" } },
      ],
    }));
    const rowOrder = [
      html.indexOf("Cognitive text"), html.indexOf("main 发给 reviewer"),
      html.indexOf("分配任务"), html.indexOf('data-testid="activity-group"'),
    ];
    expect(rowOrder.every((position) => position >= 0)).toBe(true);
    expect(rowOrder).toEqual([...rowOrder].sort((a, b) => a - b));
    expect(html).toContain('data-webui-agent-activity="delegation"');
    expect(html).toContain('data-webui-agent-activity="agent-joined-group"');
    // Collapsed groups (agent task list, nested thinking, tool rows) mount on
    // first open, so only the disclosure shells appear in the first render.
    expect(html).not.toContain('data-testid="agent-task-list"');
    expect(html).not.toContain("Thinking text");
    expect(html).not.toContain('role="button" tabindex="0"');
    expect(html).toContain("执行 2 条命令");
    expect((html.match(/data-testid="activity-group"/gu) ?? []).length).toBe(1);
  });

  it("combines a message's thinking and file tools into one activity summary", () => {
    const tools = Array.from({ length: 5 }, (_, index) => ({
      id: `read-${index}`,
      name: "read_file",
      status: "done",
      input: `file-${index}.ts`,
    }));
    const activityItems = [
      { type: "thinking" as const, text: "Reasoning details", durationMs: 1_000 },
      ...tools.map((tool) => ({ type: "tool" as const, tool })),
    ];
    const html = renderBody(assistantTurn({
      messageId: "thinking-and-files",
      answers: [],
      processParts: activityItems.map((item): ReplyProcessPart => item.type === "thinking"
        ? { type: "thinking", text: item.text, durationMs: item.durationMs }
        : { type: "tool", tool: item.tool }),
    }));
    expect(html).toContain("思考 1 次，查看 5 个文件");
    expect(html).not.toContain("已完成推理 1s");
    expect((html.match(/data-testid="activity-group"/gu) ?? []).length).toBe(1);
    expect((html.match(/data-webui-tool-call="read_file"/gu) ?? []).length).toBe(5);
    // The nested thinking row stays folded until the reader opens it.
    expect(html).toContain("思考过程");
    expect(html).not.toContain("Reasoning details");

    const expanded = renderToStaticMarkup(createElement(ReplyActivityGroup, {
      tools,
      activityItems,
      initiallyExpanded: true,
    }));
    expect(expanded).toContain('class="activity-group" data-testid="activity-group"');
    expect(expanded).toContain('aria-expanded="true"');
    expect(expanded).toContain("思考 1 次，查看 5 个文件");
    expect((expanded.match(/data-webui-tool-call="read_file"/gu) ?? []).length).toBe(5);
    for (let index = 0; index < 5; index += 1) {
      expect(expanded).toContain(`file-${index}.ts`);
    }
    expect((expanded.match(/class="webui-tool-resource-path"/gu) ?? []).length).toBe(5);
    expect((expanded.match(/class="webui-tool-chevron"/gu) ?? []).length).toBe(0);
    expect(expanded).not.toContain("Reasoning details");
  });

  it("keeps thinking standalone when its message has no tool calls", () => {
    const html = renderBody(assistantTurn({
      messageId: "thinking-only",
      answers: [],
      processParts: [{ type: "thinking", text: "Reasoning without tools" }],
    }));
    expect(html).toContain("思考 1 次");
    expect(html).not.toContain("已完成推理");
    expect(html).toContain("Reasoning without tools");
    expect(html).not.toContain('data-testid="activity-group"');
    expect(html).toContain('class="webui-thinking-block" data-webui-thinking-block="true"');
    expect(html).toContain('aria-expanded="true"');
  });

  it("renders workspace paths in list items as linked file references", () => {
    const html = renderToStaticMarkup(createElement(MarkdownDocument, {
      source: "- `src/components/Map View.tsx`",
      workspaceDir: "/workspace",
      onOpenFile: () => undefined,
    }));
    expect(html).toContain('class="webui-message-file-link"');
    expect(html).toContain('data-webui-file-reference="src/components/Map View.tsx"');
    expect(html).toContain("Map View.tsx");
  });

  it("shows an absolute read-file path as its basename without a row chevron", () => {
    const fullPath = "/home/user/workspace/brief-m3-batch-D-composer-state-and-submit.md";
    const html = renderToStaticMarkup(createElement(ReplyActivityGroup, {
      tools: [{ name: "read_file", status: "done", input: { file_path: fullPath } }],
      initiallyExpanded: true,
    }));
    expect(html).toContain(`<span class="webui-tool-resource-path" title="${fullPath}">brief-m3-batch-D-composer-state-and-submit.md</span>`);
    expect(html).not.toContain("已完成");
    expect(html).not.toContain('class="webui-tool-chevron"');
  });

  it("extracts a Windows read-file basename while retaining the full path title", () => {
    const fullPath = "C:\\Users\\reviewer\\brief-m3-batch-D-composer-state-and-submit.md";
    const html = renderToStaticMarkup(createElement(ReplyActivityGroup, {
      tools: [{ name: "read_file", status: "done", input: { file_path: fullPath } }],
      initiallyExpanded: true,
    }));
    expect(html).toContain(`title="${fullPath}"`);
    expect(html).toContain(">brief-m3-batch-D-composer-state-and-submit.md</span>");
    expect(html).not.toContain('class="webui-tool-chevron"');
  });

  it("keeps a running tool expanded and labels its actual state", () => {
    const html = renderToStaticMarkup(createElement(ReplyActivityGroup, {
      tools: [{ id: "tc-running", name: "bash", tool_call_status: 1, input: "pwd" }],
    }));
    expect(html).toContain('data-testid="activity-group"');
    expect(html).toContain('aria-expanded="true"');
    expect(html).toContain('data-webui-tool-status="running"');
    expect(html).toContain("运行中");
  });

  it("treats Preparing and Prepared statuses as pending active work", () => {
    for (const status of [4, 5]) {
      const html = renderToStaticMarkup(createElement(ReplyActivityGroup, {
        tools: [{ name: "bash", tool_call_status: status }],
      }));
      expect(html).toContain('data-active="true"');
      expect(html).toContain('data-webui-tool-status="pending"');
      expect(html).toContain('aria-expanded="true"');
    }
  });

  it("shows the representative category glyph in a folded group and combine for mixed tools", () => {
    const command = renderToStaticMarkup(createElement(ReplyActivityGroup, {
      tools: [{ name: "bash", status: "done" }, { name: "terminal", status: "done" }],
    }));
    const mixed = renderToStaticMarkup(createElement(ReplyActivityGroup, {
      tools: [{ name: "bash", status: "done" }, { name: "read_file", status: "done" }],
    }));
    expect(command).toContain('data-webui-activity-icon-category="command"');
    expect(command).not.toContain('data-active="true"');
    expect(mixed).toContain('data-webui-activity-icon-category="combine"');
  });

  it("keeps tool input, result, and error details unmounted until the row is opened", () => {
    const html = renderToStaticMarkup(createElement(ReplyActivityGroup, {
      tools: [{ name: "bash", status: "error", input: "false", result: "exit code 1", error: "command failed" }],
      initiallyExpanded: true,
    }));
    expect(html).toContain('data-webui-tool-call="bash"');
    expect(html).toContain('data-webui-tool-status="error"');
    expect(html).toContain("失败");
    // The detail body is a disclosure mount: none of its sections render
    // statically, and the raw payload stays out of the row summary.
    expect(html).not.toContain('data-webui-tool-result="true"');
    expect(html).not.toContain("command failed");
    expect(html).not.toContain("exit code 1");
  });

  it("keeps completed, failed, and interrupted outcomes distinct", () => {
    const html = renderToStaticMarkup(createElement("div", null,
      ...[
        { id: "done", name: "read", status: "done", result: "file contents" },
        { id: "failed", name: "bash", status: "failed", error: "exit 1" },
        { id: "stopped", name: "bash", status: "interrupted" },
      ].map((tool) => createElement(ReplyActivityGroup, {
        key: tool.id,
        tools: [tool],
        initiallyExpanded: true,
      })),
    ));
    expect(html).toContain('data-webui-tool-status="completed"');
    expect(html).toContain('data-webui-tool-status="error"');
    expect(html).toContain("失败");
    expect(html).toContain('data-webui-tool-status="cancelled"');
    expect(html).toContain("已取消");
    expect(html).not.toContain('data-active="true"');
  });
});

describe("turn live activity", () => {
  const loaderCount = (html: string): number =>
    (html.match(/data-testid="streaming-rose-loader"/gu) ?? []).length;

  it("renders one spinner with the elapsed time for reasoning alone", () => {
    const html = renderBody(assistantTurn({
      messageId: "reasoning-live",
      answers: ["partial answer"],
      thinking: "reasoning detail",
    }), {
      live: { streaming: true, processingStartedAtMs: Date.now() - 5_000 },
    });
    expect(loaderCount(html)).toBe(1);
    expect(html).toContain('data-webui-thinking-live-status="true"');
    expect(html).not.toContain("data-webui-ptc-program-running");
    expect(html).toContain(">推理中...<");
    expect(html).toMatch(/webui-thinking-elapsed">5s</u);
    expect(html).toContain("reasoning detail");
  });

  it("renders one spinner row when only the code program is running", () => {
    const html = renderBody(assistantTurn({
      messageId: "program-live",
      answers: [],
    }), {
      live: { streaming: false, ptcProgramRunning: true },
    });
    expect(loaderCount(html)).toBe(1);
    expect(html).toContain('data-webui-ptc-program-running="true"');
    expect(html).not.toContain('data-webui-thinking-live-status="true"');
    expect(html).toContain("运行代码 · 运行中");
    expect(html).not.toContain("推理中...");
  });

  it("keeps code running primary and reasoning secondary with a single spinner", () => {
    const html = renderBody(assistantTurn({
      messageId: "both-live",
      answers: [],
      thinking: "overlap reasoning",
    }), {
      live: { streaming: true, ptcProgramRunning: true, processingStartedAtMs: Date.now() - 5_000 },
    });
    expect(loaderCount(html)).toBe(1);
    const liveRow = html.match(/<div class="webui-turn-live-activity"[^>]*>/u)?.[0] ?? "";
    expect(liveRow).toContain('data-webui-thinking-live-status="true"');
    expect(liveRow).toContain('data-webui-ptc-program-running="true"');
    const primary = html.indexOf("运行代码 · 运行中");
    const secondary = html.indexOf(">推理中...<");
    expect(primary).toBeGreaterThan(-1);
    expect(secondary).toBeGreaterThan(primary);
    expect(html).toContain("webui-turn-live-activity-secondary");
    expect(html).toMatch(/webui-thinking-elapsed">5s</u);
    expect(html).toContain("overlap reasoning");
  });

  it("keeps the single spinner below the process and answer", () => {
    const html = renderBody(assistantTurn({
      messageId: "folded-live",
      answers: ["latest answer"],
      thinking: "folded reasoning detail",
    }), {
      live: { streaming: true },
    });
    expect(loaderCount(html)).toBe(1);
    expect(html).toContain('data-webui-thinking-live-status="true"');
    expect(html).toContain("folded reasoning detail");
    // The turn-level row is a sibling outside the process disclosure, so
    // folding the process never hides the spinner or adds a nested one.
    const liveRowIndex = html.indexOf('class="webui-turn-live-activity"');
    expect(html).toContain("latest answer");
    expect(liveRowIndex).toBeGreaterThan(html.indexOf("folded reasoning detail"));
    expect(liveRowIndex).toBeGreaterThan(html.indexOf("latest answer"));
  });

  it("ends with zero spinners while keeping reasoning details and duration", () => {
    const settled = renderBody(assistantTurn({
      messageId: "settled-turn",
      answers: ["final answer"],
      thinking: "finished reasoning",
      thinkingDurationMs: 4_000,
    }));
    expect(loaderCount(settled)).toBe(0);
    expect(settled).not.toContain("webui-turn-live-activity");
    expect(settled).not.toContain("data-webui-thinking-live-status");
    expect(settled).not.toContain("data-webui-ptc-program-running");
    expect(settled).toContain("finished reasoning");
    expect(settled).toContain(">4s<");
    expect(settled).toContain("final answer");

    const interrupted = renderBody(assistantTurn({
      messageId: "interrupted-turn",
      answers: [],
      thinking: "partial reasoning",
    }), {
      live: { streaming: false, ptcProgramRunning: false },
    });
    expect(loaderCount(interrupted)).toBe(0);
    expect(interrupted).toContain("partial reasoning");
  });
});
