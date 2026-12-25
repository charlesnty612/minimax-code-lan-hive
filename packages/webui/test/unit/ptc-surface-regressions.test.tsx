import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

import { pendingPermissionFromEvent } from "../../src/client/projection/common/event-parsers.js";
import { WebuiInteractionPanel } from "../../src/client/features/interactions/ui/InteractionPanel.public.js";
import { ReplyActivityGroup } from "../../src/client/features/reply-stream/ui/ReplyProcessBlocks.js";
import { ptcErrorText } from "../../src/client/features/reply-stream/projection/ptc-blocks.js";
import { toWebuiPendingPermissions } from "../../src/runtime/harness/result-conversion.js";
import type { WebuiPendingPermission } from "../../src/shared/contracts/interactions.js";

/**
 * Render regressions pinned here:
 *
 * - a failed PTC program with no child row keeps its own row and shows the
 *   cleaned `<ptc_error>` text, never the raw tag;
 * - a permission card from a PTC child shows the parent program description
 *   exactly once (the runtime already prefixes `PTC: ` into toolDescription,
 *   so the card must not print the same sentence twice);
 * - there is no "deny and stop" control: a denial keeps the documented
 *   behaviour and the payload's `stopPtcOnDeny` is not exposed.
 */
function permission(overrides: Partial<WebuiPendingPermission> = {}): WebuiPendingPermission {
  return {
    requestId: "req-1",
    sessionId: "s-1",
    agentName: "mavis",
    toolName: "bash",
    ruleContents: ["rm -rf build"],
    reason: "来自 PTC：需要执行命令",
    allowAlwaysSupported: true,
    createdAt: 1,
    ...overrides,
  };
}

describe("PTC permission surface", () => {
  it("carries the parent program fields from the live event and the listPending answer", () => {
    const parsed = pendingPermissionFromEvent({
      type: "permission.ask",
      payload: {
        requestId: "req-live",
        sessionId: "s-1",
        agentName: "mavis",
        toolName: "bash",
        ruleContents: [],
        reason: "需要执行命令",
        allowAlwaysSupported: false,
        createdAt: 2,
        parentToolCallId: "outer-1",
        parentToolDescription: "抓取并汇总",
      },
      timestamp: 2,
    } as never);
    expect(parsed).toMatchObject({
      parentToolCallId: "outer-1",
      parentToolDescription: "抓取并汇总",
    });

    const listed = toWebuiPendingPermissions([
      {
        requestId: "req-list",
        sessionId: "s-1",
        agentName: "mavis",
        toolName: "bash",
        ruleContents: [],
        reason: "需要执行命令",
        allowAlwaysSupported: false,
        createdAt: 3,
        parentToolDescription: "抓取并汇总",
      } as never,
    ]);
    expect(listed[0]?.parentToolDescription).toBe("抓取并汇总");
  });

  it("shows the parent description once and offers no deny-and-stop control", () => {
    const html = renderToStaticMarkup(
      createElement(WebuiInteractionPanel, {
        sessionId: "s-1",
        permissions: [
          permission({
            toolDescription: "PTC: 抓取并汇总",
            parentToolCallId: "outer-1",
            parentToolDescription: "抓取并汇总",
          }),
        ],
        onPermission: vi.fn(async () => undefined),
        onQuestionnaire: vi.fn(async () => undefined),
        onDismiss: vi.fn(async () => undefined),
      }),
    );
    expect(html.split("PTC: 抓取并汇总").length - 1).toBe(1);
    // The denial path is a plain Deny; the runtime's stop-on-deny flag is not a
    // button and its label would be the only place a user could meet it.
    expect(html).not.toMatch(/stop[\s-]*ptc|拒绝并停止/iu);
    expect(html).toContain("Deny");
  });
});

describe("PTC failed program row", () => {
  it("keeps the failed program row titled by description and projects only the cleaned ptc_error text", () => {
    const tool = {
      tool_call_name: "run_code",
      tool_call_status: 3,
      tool_call_args: JSON.stringify({ description: "抓取三条新闻" }),
      tool_call_result_data:
        '执行片段\n<ptc_error type="tool">工具参数不合法</ptc_error>\n之后',
    };
    // The row detail mounts on open (see reply-stream-static-render.test.tsx),
    // so the static markup carries the row summary while the cleaned error
    // text is pinned at the projection boundary.
    const html = renderToStaticMarkup(
      createElement(ReplyActivityGroup, {
        activityItems: [{ type: "tool", tool }],
        initiallyExpanded: true,
      }),
    );
    expect(ptcErrorText(tool)).toBe("工具参数不合法");
    expect(html).toContain('data-webui-tool-call="run_code"');
    expect(html).toContain('data-webui-tool-status="error"');
    expect(html).not.toContain("ptc_error");
    // The row is titled with the program description, not the generic label.
    expect(html).toContain("抓取三条新闻");
  });
});
