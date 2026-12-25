// PTC (Programmatic Tool Calling) in the transcript, against the built client.
//
// PTC renders an outer `run_code` program call as the ordinary child calls the
// program made. The unit suite proves the projection (`flattenPtcParts`), but
// what a user sees is a different claim: the built client has to mount the
// projected parts into real tool rows, and the outer program must not leave a
// row of its own behind. These two cases follow the two paths the client
// actually receives:
//
// 1. A reload (`getMessages`) hands back the normalised history shape, where
//    calls are named `toolCallId` and a child points at its program with
//    `parentToolCallId`. The projection reads those names, so the outer row is
//    hidden and only the child renders — the exact regression the first test
//    exists to catch.
// 2. A live turn carries `parts[]` on `agent_message`, with the runtime's
//    snake_case names. A running program has no completed child yet and its
//    own row is hidden, so the transcript owes the reader a running row; if it
//    is missing the turn looks stuck with no tool activity at all.
//
// The running row is a live-only view: `projectLiveGroupViews` only computes
// `ptcProgramRunning` while `isTurnStreamLive(streamPhase)`, so a persisted message
// with a running outer part would additionally need the unit-level live
// projection to mark it. The second case therefore drives a real streaming
// turn (send, then an `agent_message` frame) rather than seeding history.

import { expect } from "@playwright/test";

import {
  configureFixture,
  emitAgentMessage,
  emitStream,
  liveIndicator,
  openApp,
  startTurn,
  test,
} from "./harness.mjs";

test.beforeEach(async ({ page }) => {
  page.on("pageerror", (error) => console.error("BROWSER_PAGE_ERROR", error.stack ?? error.message));
  page.on("console", (message) => { if (message.type() === "error") console.error("BROWSER_CONSOLE_ERROR", message.text()); });
});

test("a reloaded PTC turn shows the child call and hides the run_code container", async ({ page }) => {
  await configureFixture(page, () => window.__fixture.setPage("A", {
    messages: [{
      msgId: "ptc-history-assistant",
      role: "assistant",
      msgContent: "Found the things.",
      // The `SessionToolCallView` shape `getMessages` returns for a PTC turn:
      // the program and its child are two normalised tool calls, and the only
      // thing tying them together is the call id.
      toolCalls: [
        {
          toolName: "run_code",
          toolCallId: "outer-1",
          toolCallStatus: 2,
          toolCallArgs: JSON.stringify({ description: "find things" }),
          toolCallResultData: "done",
        },
        {
          toolName: "web_search",
          toolCallId: "child-1",
          parentToolCallId: "outer-1",
          toolCallStatus: 2,
          toolCallArgs: "{}",
          toolCallResultData: "ok",
        },
      ],
      timestamp: 1_700_000_000_010,
    }],
    hasMore: false,
  }));
  await openApp(page, "#session=A");

  // History mounts child calls only when the reader opens the process.
  const body = page.locator('[data-webui-assistant-body="ptc-history-assistant"]');
  const trigger = body.getByTestId("turn-process-trigger");
  await expect(trigger).toBeVisible();
  if (await trigger.getAttribute("aria-expanded") === "false") await trigger.click();
  const group = body.locator(".activity-group-header");
  if (await group.getAttribute("aria-expanded") === "false") await group.click();
  const childRow = page.locator('[data-webui-tool-call="web_search"]');
  await expect(childRow).toHaveCount(1);
  await expect(childRow).toContainText("网页搜索");
  await expect(childRow).toHaveAttribute("data-webui-tool-status", "completed");

  // The outer container must not survive as a second row. Both the DOM hook
  // and the label are checked: a row that renders without the attribute would
  // still be wrong for the reader, and the label is what the hiding is for.
  await expect(page.locator('[data-webui-tool-call="run_code"]')).toHaveCount(0);
  await expect(page.getByText("运行代码")).toHaveCount(0);
});

test("a live PTC program still running shows the running program row", async ({ page }) => {
  await openApp(page, "#session=A");
  await startTurn(page, "A", "Run the synthetic PTC program");
  await expect(liveIndicator(page)).toBeVisible();

  // A streaming turn: the text part keeps the assistant group on screen (a
  // message made only of the hidden outer part projects to no items at all),
  // and the outer `run_code` part carries the live snake_case spelling.
  await emitAgentMessage(page, "A", {
    msg_id: "ptc-live-program",
    parts: [
      { id: "ptc-live-program-text", type: "text", content: "Assembling the program's result." },
      {
        id: "ptc-live-program-outer",
        type: "tool_call",
        tool_call: {
          tool_call_name: "run_code",
          tool_call_id: "outer-live-1",
          tool_call_status: 1,
          tool_call_args: JSON.stringify({ description: "running" }),
        },
      },
    ],
  });

  // Keep the program state observable while using the shared reasoning label.
  const runningRow = page.locator('[data-webui-ptc-program-running="true"]');
  await expect(runningRow).toBeVisible();
  await expect(runningRow).toHaveText("推理中...");

  // The container's own row is still hidden while it runs — the running row
  // replaces it rather than sitting beside it.
  await expect(page.locator('[data-webui-tool-call="run_code"]')).toHaveCount(0);
});

test("out-of-order PTC history rows and duplicate child calls render once", async ({ page }) => {
  await configureFixture(page, () => window.__fixture.setPage("A", {
    messages: [{
      msgId: "ptc-out-of-order",
      role: "assistant",
      msgContent: "Out of order.",
      toolCalls: [
        {
          toolName: "web_search",
          toolCallId: "child-out-of-order",
          parentToolCallId: "outer-out-of-order",
          toolCallStatus: 2,
          toolCallArgs: "{}",
          toolCallResultData: "ok",
        },
        {
          toolName: "run_code",
          toolCallId: "outer-out-of-order",
          toolCallStatus: 2,
          toolCallArgs: JSON.stringify({ description: "out of order program" }),
          toolCallResultData: "done",
        },
        {
          toolName: "web_search",
          toolCallId: "child-out-of-order",
          parentToolCallId: "outer-out-of-order",
          toolCallStatus: 2,
          toolCallArgs: "{}",
          toolCallResultData: "ok",
        },
      ],
      timestamp: 1_700_000_000_040,
    }],
    hasMore: false,
  }));
  await openApp(page, "#session=A");
  const body = page.locator('[data-webui-assistant-body="ptc-out-of-order"]');
  const trigger = body.getByTestId("turn-process-trigger");
  await expect(trigger).toBeVisible();
  if (await trigger.getAttribute("aria-expanded") === "false") await trigger.click();
  const group = body.locator(".activity-group-header");
  if (await group.getAttribute("aria-expanded") === "false") await group.click();

  const childRow = page.locator('[data-webui-tool-call="web_search"]');
  await expect(childRow).toHaveCount(1);
  await expect(childRow).toContainText("网页搜索");
  await expect(childRow).toHaveAttribute("data-webui-tool-status", "completed");
  await expect(page.locator('[data-webui-tool-call="run_code"]')).toHaveCount(0);
  await expect(page.getByText("out of order program")).toHaveCount(0);
});

test("a failed PTC parent keeps its own error beside child failures without repeating them", async ({ page }) => {
  await configureFixture(page, () => window.__fixture.setPage("A", {
    messages: [{
      msgId: "ptc-parent-failure",
      role: "assistant",
      msgContent: "The program failed.",
      toolCalls: [
        {
          toolName: "run_code",
          toolCallId: "outer-failed",
          toolCallStatus: 3,
          toolCallArgs: JSON.stringify({ description: "failed program" }),
          toolCallResultData: '<ptc_error type="tool">子调用失败文本</ptc_error>',
          error: "父程序自身错误",
        },
        {
          toolName: "bash",
          toolCallId: "child-failed",
          parentToolCallId: "outer-failed",
          toolCallStatus: 3,
          toolCallArgs: JSON.stringify({ command: "exit 1" }),
          error: "子调用失败文本",
        },
      ],
      timestamp: 1_700_000_000_041,
    }],
    hasMore: false,
  }));
  await openApp(page, "#session=A");
  const body = page.locator('[data-webui-assistant-body="ptc-parent-failure"]');
  const trigger = body.getByTestId("turn-process-trigger");
  await expect(trigger).toBeVisible();
  if (await trigger.getAttribute("aria-expanded") === "false") await trigger.click();
  const group = body.locator(".activity-group-header");
  if (await group.getAttribute("aria-expanded") === "false") await group.click();
  const rows = body.locator(".webui-tool-row");
  for (let index = 0; index < await rows.count(); index += 1) {
    const summary = rows.nth(index).locator(".webui-tool-row-summary");
    if (await summary.getAttribute("aria-expanded") === "false") await summary.click();
  }
  const childRow = body.locator('[data-webui-tool-call="bash"]');
  await expect(childRow).toHaveCount(1);
  await expect(childRow).toHaveAttribute("data-webui-tool-status", "error");
  const text = await body.innerText();
  expect(text).toContain("父程序自身错误");
  expect(text.split("子调用失败文本").length - 1).toBe(1);
});

test("a running PTC program with a completed child keeps one child row and one reasoning row", async ({ page }) => {
  await openApp(page, "#session=A");
  await startTurn(page, "A", "Run a partial PTC program");
  await emitAgentMessage(page, "A", {
    msg_id: "ptc-partial-child",
    parts: [
      { id: "ptc-partial-text", type: "text", content: "Partial program." },
      { id: "ptc-partial-thinking", type: "thinking", content: "Checking a partial program." },
      {
        id: "ptc-partial-outer",
        type: "tool_call",
        tool_call: {
          tool_call_name: "run_code",
          tool_call_id: "outer-partial",
          tool_call_status: 1,
          tool_call_args: JSON.stringify({ description: "partial program" }),
        },
      },
      {
        id: "ptc-partial-child",
        type: "tool_call",
        tool_call: {
          tool_call_name: "bash",
          tool_call_id: "child-partial",
          parent_tool_call_id: "outer-partial",
          tool_call_status: 2,
          tool_call_args: JSON.stringify({ command: "echo partial" }),
          tool_call_result_data: "partial output",
        },
      },
    ],
  });
  const body = page.locator('[data-webui-assistant-body="ptc-partial-child"]');
  await expect(body).toContainText("Partial program.");
  const group = body.locator(".activity-group-header");
  if (await group.getAttribute("aria-expanded") === "false") await group.click();
  await expect(body.locator('[data-webui-tool-call="bash"]')).toHaveCount(1);
  await expect(body.locator('[data-webui-tool-call="bash"]')).toContainText("终端");
  await expect(body.locator('[data-webui-tool-call="run_code"]')).toHaveCount(0);
  await expect(body.locator(".webui-turn-live-activity")).toHaveCount(1);
  await expect(body.locator(".webui-turn-live-activity")).toHaveText("推理中...");
  await emitStream(page, "A", { dataJson: "[DONE]" });
  await expect(page.locator(".webui-turn-live-activity")).toHaveCount(0);
});

test("a PTC media note renders one attachment and adds no second row", async ({ page }) => {
  // §4.3 item 4: the note is text the model reads, not another attachment. The
  // projection test pins the parts; this pins what the reader actually sees.
  await configureFixture(page, () =>
    window.__fixture.setPage("A", {
      messages: [
        {
          msgId: "ptc-media-note",
          role: "assistant",
          msgContent:
            '看这张图\n<media src="https://example.invalid/a.png" name="a.png" />\n[Image: original 100x100, displayed at 50x50. Context.]',
          timestamp: 1_700_000_000_010,
        },
      ],
      hasMore: false,
    }),
  );
  await openApp(page, "#session=A");
  await expect(page.getByTestId("delivered-assets-list")).toHaveCount(1);
  await expect(page.locator(".webui-delivered-asset")).toHaveCount(1);
  // The dimension note stays text: it neither becomes a second asset nor a
  // second delivered-assets list.
  await expect(page.getByText("original 100x100", { exact: false })).toHaveCount(1);
  await expect(page.getByTestId("delivered-assets-list")).toHaveCount(1);
});

test("overlapping reasoning and a running PTC program share one live activity row", async ({ page }) => {
  await openApp(page, "#session=A");
  await startTurn(page, "A", "Run the synthetic PTC overlap");
  await expect(liveIndicator(page)).toBeVisible();
  await emitAgentMessage(page, "A", {
    msg_id: "ptc-overlap-live",
    parts: [
      { id: "ptc-overlap-thinking", type: "thinking", content: "Checking the running program." },
      { id: "ptc-overlap-text", type: "text", content: "Program is starting." },
      {
        id: "ptc-overlap-outer",
        type: "tool_call",
        tool_call: {
          tool_call_name: "run_code",
          tool_call_id: "outer-overlap-1",
          tool_call_status: 1,
          tool_call_args: JSON.stringify({ description: "watch overlap" }),
        },
      },
    ],
  });
  const body = page.locator('[data-webui-assistant-body="ptc-overlap-live"]');
  const liveRow = body.locator(".webui-turn-live-activity");
  await expect(liveRow).toHaveCount(1);
  await expect(body.locator('[data-webui-thinking-live-status="true"]')).toHaveCount(1);
  await expect(body.locator('[data-webui-ptc-program-running="true"]')).toHaveCount(1);
  await expect(page.getByTestId("streaming-rose-loader")).toHaveCount(1);
  await expect(liveRow).toHaveText("推理中...");

  const expectActivityBelowContent = async () => {
    await expect.poll(() => liveRow.evaluate((row) => {
      const siblings = [...row.parentElement.children].filter((child) => child !== row && child.getClientRects().length);
      return siblings.length > 0 && siblings.every((child) =>
        child.getBoundingClientRect().bottom <= row.getBoundingClientRect().top + 1);
    })).toBe(true);
  };
  await expect(body).toContainText("Checking the running program.");
  await expectActivityBelowContent();
  const geometry = await liveRow.evaluate((row) => {
    const loader = row.querySelector('[data-testid="streaming-rose-loader"]');
    const copy = row.querySelector(".webui-turn-live-activity-copy");
    if (!loader || !copy) return null;
    const loaderBox = loader.getBoundingClientRect();
    const copyBox = copy.getBoundingClientRect();
    return {
      loaderRight: loaderBox.right,
      loaderCenter: (loaderBox.top + loaderBox.bottom) / 2,
      copyLeft: copyBox.left,
      copyCenter: (copyBox.top + copyBox.bottom) / 2,
    };
  });
  expect(geometry).not.toBeNull();
  expect(geometry.loaderRight).toBeLessThanOrEqual(geometry.copyLeft + 1);
  expect(Math.abs(geometry.loaderCenter - geometry.copyCenter)).toBeLessThan(8);

  await page.emulateMedia({ reducedMotion: "no-preference" });
  const loader = body.locator('[data-testid="streaming-rose-loader"]');
  await loader.scrollIntoViewIfNeeded();
  const first = await loader.screenshot({ path: test.info().outputPath("ptc-overlap-loader-frame-a.png") });
  await page.waitForTimeout(350);
  const second = await loader.screenshot({ path: test.info().outputPath("ptc-overlap-loader-frame-b.png") });
  expect(Buffer.compare(first, second)).not.toBe(0);
  await liveRow.screenshot({ path: test.info().outputPath("ptc-overlap-live-row.png") });

  await body.getByTestId("turn-process-trigger").click();
  await expect(liveRow).toHaveCount(1);
  await expect(page.getByTestId("streaming-rose-loader")).toHaveCount(1);
  await expectActivityBelowContent();
  await expect(body).toContainText("Program is starting.");
  await body.screenshot({ path: test.info().outputPath("live-activity-below-answer.png"), animations: "disabled" });

  await emitStream(page, "A", { dataJson: "[DONE]" });
  await expect(page.locator(".webui-turn-live-activity")).toHaveCount(0);
  await expect(page.locator('[data-testid="streaming-rose-loader"]')).toHaveCount(0);
});

test("the turn-level row owns the only page loader across live part frames until DONE", async ({ page }) => {
  await openApp(page, "#session=A");
  await startTurn(page, "A", "测试活动状态");
  // First frame before any agent message: the transcript fallback is the one
  // and only animation.
  await expect(page.getByText("思考中…")).toBeVisible();
  await expect(page.getByTestId("streaming-rose-loader")).toHaveCount(1);
  await expect(page.locator('[data-webui-live-thinking="true"]')).toHaveCount(1);
  await expect(page.locator(".webui-turn-live-activity")).toHaveCount(0);

  const emit = (parts) => emitAgentMessage(page, "A", {
    msg_id: "independent-overlap",
    parts,
  });
  const text = { id: "text", type: "text", content: "程序正在处理数据。" };
  const thought = { id: "thought", type: "thinking", content: "我要检查运行结果。" };
  const run = {
    id: "run",
    type: "tool_call",
    tool_call: {
      tool_call_name: "run_code",
      tool_call_id: "outer2",
      tool_call_status: 1,
      tool_call_args: JSON.stringify({ description: "模拟执行" }),
    },
  };
  const expectSinglePageLoader = async () => {
    await expect(page.getByTestId("streaming-rose-loader")).toHaveCount(1);
    await expect(page.locator('[data-webui-live-thinking="true"]')).toHaveCount(0);
    await expect(page.getByText("思考中…")).toHaveCount(0);
  };

  // Code-only parts: the assistant row replaces the transcript fallback.
  await emit([text, run]);
  const runningRow = page.locator('[data-webui-ptc-program-running="true"]');
  await expect(runningRow).toBeVisible();
  await page.waitForTimeout(500);
  await expectSinglePageLoader();
  await expect(runningRow).toHaveText("推理中...");
  await page.screenshot({ path: test.info().outputPath("03-code-only.png") });

  // Overlap: still one whole-page loader, and the row remains the owner over
  // several sampled frames.
  await emit([thought, text, run]);
  const body = page.locator('[data-webui-assistant-body="independent-overlap"]');
  const liveRow = page.locator(".webui-turn-live-activity");
  await expect(page.locator('[data-webui-thinking-live-status="true"]')).toBeVisible();
  await expect(page.locator('[data-webui-ptc-program-running="true"]')).toBeVisible();
  for (let sample = 0; sample < 3; sample += 1) {
    await page.waitForTimeout(200);
    await expectSinglePageLoader();
    await expect(liveRow).toHaveCount(1);
    await expect(liveRow).toHaveText("推理中...");
  }
  await page.screenshot({ path: test.info().outputPath("03-overlap-single-loader.png") });

  // Folding and expanding the process never exposes a second animation.
  await body.getByTestId("turn-process-trigger").click();
  await expectSinglePageLoader();
  await expect(liveRow).toHaveCount(1);
  await body.getByTestId("turn-process-trigger").click();
  await expectSinglePageLoader();
  await expect(liveRow).toHaveCount(1);

  // Reasoning only: the body still owns the one animation.
  await emit([thought, text]);
  await expect(page.locator('[data-webui-ptc-program-running="true"]')).toHaveCount(0);
  await expect(liveRow).toHaveText("推理中...");
  await expectSinglePageLoader();

  // No reasoning and no running code: the transcript fallback is restored.
  await emit([text]);
  await expect(liveRow).toHaveCount(0);
  await expect(page.locator('[data-webui-live-thinking="true"]')).toHaveCount(1);
  await expect(page.getByText("思考中…")).toBeVisible();
  await expect(page.getByTestId("streaming-rose-loader")).toHaveCount(1);

  await emitStream(page, "A", { dataJson: "[DONE]" });
  await page.waitForTimeout(500);
  await expect(page.getByTestId("streaming-rose-loader")).toHaveCount(0);
  await expect(page.locator('[data-webui-live-thinking="true"]')).toHaveCount(0);
  await expect(page.locator(".webui-turn-live-activity")).toHaveCount(0);
  await page.screenshot({ path: test.info().outputPath("03-after-done.png") });
});

test("stopping a part-streamed turn clears every page loader and keeps partial details", async ({ page }) => {
  await openApp(page, "#session=A");
  await startTurn(page, "A", "测试中断活动状态");
  await expect(page.getByText("思考中…")).toBeVisible();
  const text = { id: "text-stop", type: "text", content: "中断前的部分文本。" };
  const thought = { id: "thought-stop", type: "thinking", content: "中断前的推理内容。" };
  const run = {
    id: "run-stop",
    type: "tool_call",
    tool_call: {
      tool_call_name: "run_code",
      tool_call_id: "outer-stop",
      tool_call_status: 1,
      tool_call_args: JSON.stringify({ description: "模拟中断" }),
    },
  };
  await emitAgentMessage(page, "A", { msg_id: "independent-stop", parts: [thought, text, run] });
  const liveRow = page.locator(".webui-turn-live-activity");
  await expect(liveRow).toHaveCount(1);
  await expect(page.getByTestId("streaming-rose-loader")).toHaveCount(1);
  await expect(page.locator('[data-webui-live-thinking="true"]')).toHaveCount(0);

  await page.locator("[data-webui-composer-stop]").click();
  await expect(page.locator("[data-webui-composer-stop]")).toHaveCount(0);
  await expect(page.getByTestId("streaming-rose-loader")).toHaveCount(0);
  await expect(page.locator(".webui-turn-live-activity")).toHaveCount(0);
  await expect(page.locator('[data-webui-live-thinking="true"]')).toHaveCount(0);
  await expect(page.getByText("中断前的部分文本。")).toBeVisible();
  await expect(page.getByText("中断前的推理内容。")).toBeVisible();
  await page.screenshot({ path: test.info().outputPath("03-after-interrupt.png") });
});

test("an ended turn without authoritative duration does not invent elapsed time", async ({ page }) => {
  await openApp(page, "#session=A");
  await startTurn(page, "A", "测试缺少耗时的结束");
  await emitAgentMessage(page, "A", {
    msg_id: "ended-without-duration",
    thinking_content: "没有耗时数据的推理。",
    msg_content: "没有耗时数据的回答。",
  });
  await expect(page.getByText("没有耗时数据的回答。")).toBeVisible();
  await emitStream(page, "A", { dataJson: "[DONE]" });
  const summary = page.getByTestId("turn-process-trigger");
  await expect(summary).toHaveAttribute("data-summary-text", "思考 1 次，共执行 0 秒");
  await expect(page.getByTestId("turn-output-rate")).toHaveCount(0);
  await expect(page.getByText("没有耗时数据的推理。")).toBeVisible();
  await page.screenshot({ path: test.info().outputPath("03-ended-without-duration.png") });
});

test("an ended turn with authoritative duration shows the reported seconds", async ({ page }) => {
  await openApp(page, "#session=A");
  await startTurn(page, "A", "测试权威耗时");
  await emitAgentMessage(page, "A", {
    msg_id: "ended-with-duration",
    thinking_content: "有权威耗时数据的推理。",
    msg_content: "有权威耗时数据的回答。",
    usage: { request_duration_ms: 3000, output_tokens: 30 },
  });
  await expect(page.getByText("有权威耗时数据的回答。")).toBeVisible();
  await emitStream(page, "A", { dataJson: "[DONE]" });
  const summary = page.getByTestId("turn-process-trigger");
  await expect(summary).toHaveAttribute("data-summary-text", "思考 1 次，共执行 3 秒");
  await expect(page.getByTestId("turn-output-rate")).toContainText("10 token/s");
  await expect(page.getByText("有权威耗时数据的推理。")).toBeVisible();
  await page.screenshot({ path: test.info().outputPath("03-ended-with-duration.png") });
});
