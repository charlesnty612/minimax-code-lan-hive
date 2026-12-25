import { describe, expect, it } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { ReplyTranscript } from "../../src/client/features/reply-stream/ui/ReplyTranscript.public.js";
import { ReplyThinkingBlock, ReplyToolResults } from "../../src/client/features/reply-stream/ui/ReplyProcessBlocks.js";
import { buildReplyTurns } from "../../src/client/features/reply-stream/projection/reply-blocks.js";
import { projectToolActivity } from "../../src/client/features/reply-stream/projection/tool-blocks.js";
import type { WebuiClientMessage } from "../../src/client/features/transcript/contracts/message-view.js";

function resolvedToolEntry(tool: Record<string, unknown>, fallbackId = "fallback-tool") {
  const activity = projectToolActivity(tool, fallbackId);
  return { tool, fallbackId, activity, identity: activity.id };
}

function renderMessages(messages: readonly WebuiClientMessage[], queryCollapseViews?: Parameters<typeof buildReplyTurns>[0]["queryCollapseViews"]): string {
  const turns = buildReplyTurns({ messages, queryCollapseViews, sessionId: "session-1" });
  return renderToStaticMarkup(
    createElement(ReplyTranscript, {
      turns,
      workspaceDir: "/tmp/workspace",
      transcriptCommands: {},
    }),
  );
}

describe("reply-stream static render", () => {
  it("renders a settled answer once with clickable markdown links and no entry animation", () => {
    const messages: WebuiClientMessage[] = [
      { msgId: "user-1", role: "user", msgContent: "Question", turnId: "turn-1", timestamp: 1_700_000_000_000, actions: { edit: true } },
      { msgId: "assistant-1", role: "assistant", turnId: "turn-1", msgContent: "See [docs](https://example.com/docs) for details.", timestamp: 1_700_000_001_000 },
    ];
    const html = renderMessages(messages);
    expect(html).not.toContain("message-animate-in");
    expect(html).toContain('data-testid="user-message-edit-button"');
    expect(html).toContain('data-webui-message-role="assistant"');
    expect(html).toContain('href="https://example.com/docs"');
    expect(html).toContain(">docs<");
    expect(html.match(/See /g) ?? []).toHaveLength(1);
    expect(html.match(/webui-assistant-answer/g) ?? []).toHaveLength(1);
  });

  it("keeps collapsed process details unmounted on first render", () => {
    const messages: WebuiClientMessage[] = [
      { msgId: "assistant-1", role: "assistant", turnId: "turn-1", msgContent: "Visible answer", toolCalls: [{ name: "bash", status: "completed", input: "echo hi", result: "secret tool output" }] },
    ];
    const collapsed = renderMessages(messages);
    expect(collapsed).toContain("Visible answer");
    expect(collapsed).not.toContain('data-webui-tool-call="bash"');
    expect(collapsed).not.toContain("secret tool output");
    expect(collapsed).not.toContain("message-animate-in");

    // Even a forced process disclosure keeps the collapsed single-tool
    // activity group folded, so its row mounts only after the reader opens it.
    const withQuery = renderMessages([
      { msgId: "assistant-q", role: "assistant", msgContent: "Visible answer", queryKey: "q-1", toolCalls: [{ name: "bash", status: "completed", input: "echo hi", result: "secret tool output" }] },
    ], [{
      queryKey: "q-1",
      currentTurnId: "turn-1",
      processingStartedAtMs: 1_000,
      processingFinishedAtMs: 5_000,
      forceExpanded: true,
    }]);
    expect(withQuery).toContain("Visible answer");
    expect(withQuery).toContain("执行 1 条命令");
    expect(withQuery).not.toContain('data-webui-tool-call="bash"');
    expect(withQuery).not.toContain("secret tool output");

    // A mounted tool list renders the row summary, while the tool detail body
    // stays unmounted until that row is opened.
    const toolList = renderToStaticMarkup(
      createElement(ReplyToolResults, {
        entries: [resolvedToolEntry({ name: "bash", status: "completed", input: "echo hi", result: "secret tool output" })],
      }),
    );
    expect(toolList).toContain('data-webui-tool-call="bash"');
    expect(toolList).not.toContain('data-webui-tool-result="true"');
    expect(toolList).not.toContain("secret tool output");
  });

  it("mounts historical thinking directly in a keyboard-accessible card", () => {
    const html = renderToStaticMarkup(createElement(ReplyThinkingBlock, { text: "Shown reasoning", durationMs: 1_500 }));
    expect(html).toContain("Shown reasoning");
    expect(html).toContain('tabindex="0"');
    expect(html).toContain('aria-expanded="true"');
  });
});
