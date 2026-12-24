/**
 * The transcript Mini App suggestion card: source projection, stable request
 * identity, admitted markup and the create/dismiss/recommendation binding.
 *
 * The card's runtime admission and creation calls are exercised by the
 * Launchpad operation tests and the runtime integration suites; here the
 * projection and rendered contract are pure, so no DOM is needed.
 */
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

import {
  readWebuiTranscriptMiniAppSuggestion,
  stripWebuiMiniAppSuggestionText,
  webuiMiniAppSuggestionCreationRequest,
  webuiMiniAppSuggestionRequestId,
} from "../../src/client/features/transcript/projection/miniapp-suggestion.js";
import { MiniAppSuggestionCardContent } from "../../src/client/features/transcript/ui/MiniAppSuggestionCard.public.js";

const BRIEF = {
  title: "错题记录器",
  reason: "重复记录练习错题",
  accepted: "用户认可按题型统计",
  rules: "保留题型统计",
  inputs: "每日错题",
  outputs: "按题型汇总",
};

const RESULT = JSON.stringify({
  isError: false,
  details: { kind: "miniapp_suggestion", miniapp_suggestion: BRIEF },
});

describe("reading a Mini App suggestion from an assistant transcript block", () => {
  it("reads a finished wrap_up result with either tool-call spelling", () => {
    const snake = readWebuiTranscriptMiniAppSuggestion({
      sessionId: "session-1",
      messageId: "message-4",
      tools: [
        {
          tool_call_name: "read_file",
          tool_call_status: 2,
          tool_call_result_data: "{}",
        },
        {
          tool_call_name: "wrap_up",
          tool_call_status: 2,
          tool_call_result_data: RESULT,
        },
      ],
    });
    expect(snake).toEqual({
      requestId: webuiMiniAppSuggestionRequestId("session-1", "message-4"),
      sourceMessageId: "message-4",
      brief: BRIEF,
      legacyTag: false,
    });
    expect(snake?.requestId).toMatch(/^[a-zA-Z0-9_.:-]+$/);
    expect(snake?.requestId.length).toBeLessThanOrEqual(128);
    expect(snake?.requestId).toBe(
      readWebuiTranscriptMiniAppSuggestion({
        sessionId: "session-1",
        messageId: "message-4",
        tools: [
          {
            toolName: "wrap_up",
            toolCallStatus: 2,
            toolCallResultData: RESULT,
          },
        ],
      })?.requestId,
    );
  });

  it("does not offer an unfinished or malformed wrap_up call", () => {
    expect(
      readWebuiTranscriptMiniAppSuggestion({
        sessionId: "session-1",
        messageId: "message-4",
        tools: [
          {
            tool_call_name: "wrap_up",
            tool_call_status: 1,
            tool_call_result_data: RESULT,
          },
        ],
      }),
    ).toBeUndefined();
    expect(
      readWebuiTranscriptMiniAppSuggestion({
        sessionId: "session-1",
        messageId: "message-4",
        tools: [
          {
            tool_call_name: "wrap_up",
            tool_call_status: 2,
            tool_call_result_data: JSON.stringify({ details: { kind: "other" } }),
          },
        ],
      }),
    ).toBeUndefined();
    expect(
      readWebuiTranscriptMiniAppSuggestion({
        messageId: "message-4",
        tools: [{ tool_call_name: "wrap_up", tool_call_status: 2 }],
      }),
    ).toBeUndefined();
  });

  it("reads the legacy inline tag and strips it from rendered prose", () => {
    const text =
      "可以把它做成应用。\n<genui-miniapp-suggestion title=\"月度记账\" reason=\"重复记账\" accepted=\"用户认可月汇总\" rules=\"保留月汇总\" inputs=\"消费记录\" outputs=\"月度报表\"/>";
    const suggestion = readWebuiTranscriptMiniAppSuggestion({
      sessionId: "session-1",
      messageId: "message-9",
      answers: [text],
    });
    expect(suggestion).toMatchObject({
      sourceMessageId: "message-9",
      legacyTag: true,
      brief: {
        title: "月度记账",
        reason: "重复记账",
        accepted: "用户认可月汇总",
        rules: "保留月汇总",
        inputs: "消费记录",
        outputs: "月度报表",
      },
    });
    const stripped = stripWebuiMiniAppSuggestionText([text]);
    expect(stripped?.[0]).toContain("可以把它做成应用。");
    expect(stripped?.[0]).not.toContain("<genui-miniapp-suggestion");
  });

  it("binds create to the reviewed snapshot and preserves every field", () => {
    const suggestion = readWebuiTranscriptMiniAppSuggestion({
      sessionId: "session-1",
      messageId: "message-4",
      tools: [
        { toolName: "wrap_up", toolCallStatus: 2, toolCallResultData: RESULT },
      ],
    })!;
    const request = webuiMiniAppSuggestionCreationRequest(
      suggestion,
      "session-1",
      "miniapp-create-1",
    );
    expect(request).toMatchObject({
      requestId: "miniapp-create-1",
      sourceSessionId: "session-1",
      recommendationId: suggestion.requestId,
    });
    for (const value of Object.values(BRIEF)) {
      expect(request.requirements).toContain(value);
    }
  });
});

describe("the Mini App suggestion card contract", () => {
  it("renders nothing before admission, then the reviewed brief and actions", () => {
    const html = renderToStaticMarkup(
      createElement(MiniAppSuggestionCardContent, {
        brief: BRIEF,
        requestId: "miniapp-suggestion-1",
        phase: "shown",
        onCreate: () => undefined,
        onDismiss: () => undefined,
      }),
    );
    expect(html).toContain('data-testid="miniapp-suggestion-card"');
    expect(html).toContain('class="webui-card webui-miniapp-suggestion"');
    expect(html).toContain("webui-miniapp-suggestion-title");
    expect(html).toContain("webui-miniapp-suggestion-reason");
    expect(html).toContain("webui-miniapp-suggestion-actions");
    expect(html).toContain("错题记录器");
    expect(html).toContain("重复记录练习错题");
    expect(html).toContain("用户认可按题型统计");
    expect(html).toContain("保留题型统计");
    expect(html).toContain("每日错题");
    expect(html).toContain("按题型汇总");
    expect(html).toContain('data-testid="miniapp-suggestion-create"');
    expect(html).toContain('data-testid="miniapp-suggestion-dismiss"');

    const created = renderToStaticMarkup(
      createElement(MiniAppSuggestionCardContent, {
        brief: BRIEF,
        requestId: "miniapp-suggestion-1",
        phase: "created",
        onCreate: () => undefined,
        onDismiss: () => undefined,
      }),
    );
    expect(created).toContain('data-testid="miniapp-suggestion-created"');
    expect(created).not.toContain('data-testid="miniapp-suggestion-create"');
    expect(created).toMatch(
      /<div class="webui-miniapp-suggestion-created" role="status" aria-live="polite" aria-atomic="true" data-testid="miniapp-suggestion-created">/u,
    );

    const creating = renderToStaticMarkup(
      createElement(MiniAppSuggestionCardContent, {
        brief: BRIEF,
        requestId: "miniapp-suggestion-1",
        phase: "creating",
        onCreate: () => undefined,
        onDismiss: () => undefined,
      }),
    );
    expect(creating).toContain("正在创建…");
    expect(creating).toMatch(
      /<button(?=[^>]*data-testid="miniapp-suggestion-create")(?=[^>]*disabled="")[^>]*>/u,
    );
    expect(creating).toMatch(
      /<button(?=[^>]*data-testid="miniapp-suggestion-dismiss")(?=[^>]*disabled="")[^>]*>/u,
    );

    // The card's failures are said once through the toast, not drawn in the
    // card: the shared component carries the announcement and the marker.
    const cardSource = readFileSync(
      new URL(
        "../../src/client/features/transcript/ui/MiniAppSuggestionCard.public.tsx",
        import.meta.url,
      ),
      "utf8",
    );
    expect(cardSource).toContain("useWebuiToastError(");
    expect(cardSource).toContain('testId: "miniapp-suggestion-error"');
    expect(cardSource).not.toContain("FeedbackError");
  });

  it("renders long recommendation fields verbatim on the shared card layout", () => {
    const longBrief = {
      title: "一个足够长的推荐应用名称，用于验证窄屏不会把标题挤出卡片边界",
      reason: "理由包含很长的一段连续文本以及无法断行的路径/workspace/very/long/path",
      accepted: "用户认可按题型统计并保留每一次练习的原始记录与错因",
      rules: "固定规则保留错题来源与统计口径，不因界面宽度改变结构",
      inputs: "每日错题、原始截图路径与补充说明",
      outputs: "按题型汇总的长期统计视图与可追溯明细",
    };
    const html = renderToStaticMarkup(
      createElement(MiniAppSuggestionCardContent, {
        brief: longBrief,
        requestId: "miniapp-suggestion-long",
        phase: "shown",
        onCreate: () => undefined,
        onDismiss: () => undefined,
      }),
    );
    for (const value of Object.values(longBrief)) expect(html).toContain(value);
    expect(html).toContain('class="webui-card webui-miniapp-suggestion"');

    const css = readFileSync(
      new URL(
        "../../src/client/features/transcript/ui/transcript.css",
        import.meta.url,
      ),
      "utf8",
    );
    expect(css).toMatch(/\.webui-miniapp-suggestion\s*\{[^}]*max-width:\s*100%;/su);
    expect(css).toMatch(/\.webui-miniapp-suggestion-details\s*\{[^}]*grid-template-columns:\s*repeat\(2, minmax\(0, 1fr\)\);/su);
    expect(css).toMatch(/\.webui-miniapp-suggestion-details dd\s*\{[^}]*overflow-wrap:\s*anywhere;/su);
    expect(css).toMatch(/\.webui-miniapp-suggestion-actions\s*\{[^}]*flex-wrap:\s*wrap;/su);
    expect(css).toMatch(/@media \(max-width: 520px\)\s*\{\s*\.webui-miniapp-suggestion-details\s*\{[^}]*grid-template-columns:\s*minmax\(0, 1fr\);/su);
  });

  it("is wired from the transcript and routes create into the authoring session", () => {
    const messageItem = readFileSync(
      new URL(
        "../../src/client/features/transcript/ui/MessageItem.tsx",
        import.meta.url,
      ),
      "utf8",
    );
    expect(messageItem).toContain("readWebuiTranscriptMiniAppSuggestion");
    expect(messageItem).toContain("<MiniAppSuggestionCard");
    expect(messageItem).toContain("stripWebuiMiniAppSuggestionText");

    const application = readFileSync(
      new URL("../../src/client/application/create-application.ts", import.meta.url),
      "utf8",
    );
    for (const method of [
      "reviewMiniAppSuggestion",
      "dismissMiniAppSuggestion",
      "cancelMiniAppSuggestion",
      "startMiniAppCreation",
    ]) {
      expect(application).toContain(method);
    }
    const shell = readFileSync(
      new URL(
        "../../src/client/shell/WebuiClientFoundationApp.tsx",
        import.meta.url,
      ),
      "utf8",
    );
    expect(shell).toContain("commands.startMiniAppCreation");
    expect(shell).toContain("selectSession(creation.sessionId)");
  });
});
