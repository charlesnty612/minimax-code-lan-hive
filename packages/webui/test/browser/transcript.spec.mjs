import { expect } from "@playwright/test";
import { writeFile } from "node:fs/promises";

import { attachJsonEvidence, configureFixture, emitAgentMessage, emitStream, liveIndicator, openApp, requestCount, startTurn, switchSession, test } from "./harness.mjs";

test.beforeEach(async ({ page }) => {
  page.on("pageerror", (error) => console.error("BROWSER_PAGE_ERROR", error.stack ?? error.message));
  page.on("console", (message) => { if (message.type() === "error") console.error("BROWSER_CONSOLE_ERROR", message.text()); });
});

async function openHistoryToolRows(page, messageId) {
  const body = page.locator(`[data-webui-assistant-body="${messageId}"]`);
  const process = body.getByTestId("turn-process-trigger");
  await expect(process).toBeVisible();
  if (await process.getAttribute("aria-expanded") === "false") await process.click();
  const group = body.locator(".activity-group-header").first();
  await expect(group).toBeVisible();
  if (await group.getAttribute("aria-expanded") === "false") await group.click();
  return body;
}

async function openToolRowAndReadSections(row) {
  await row.locator(".webui-tool-row-summary").click();
  await expect(row.locator(".webui-tool-detail")).toBeVisible();
  await expect(row.locator(".webui-tool-detail-section").first()).toBeVisible();
  return row.locator(".webui-tool-detail-section").evaluateAll((sections) => sections.map((section) => ({
    label: section.querySelector(".webui-tool-detail-label")?.textContent?.trim() ?? "",
    value: section.querySelector("pre")?.textContent ?? "",
  })));
}

async function stageHistoryToolPage(page, messageId, toolCalls) {
  await page.addInitScript(({ messageId, toolCalls }) => {
    window.__WEBUI_FIXTURE_SETUP__ ??= [];
    window.__WEBUI_FIXTURE_SETUP__.push(() => {
      window.__fixture.setPage("A", {
        messages: [{
          msgId: messageId,
          role: "assistant",
          msgContent: "Synthetic resource history.",
          toolCalls,
          timestamp: 1_700_000_000_050,
        }],
        hasMore: false,
      });
    });
  }, { messageId, toolCalls });
}

async function activateRailSessionLink(page, sessionId) {
  const link = page.locator(`[data-webui-session-link="${sessionId}"]`).first();
  await link.focus();
  await expect(link).toBeFocused();
  await page.keyboard.press("Enter");
}

async function expectSkillRow(row, name) {
  await expect(row.locator(".webui-tool-label")).toHaveText("加载技能");
  await expect(row.locator(".webui-activity-resource-button")).toHaveText(name);
  const rowText = await row.innerText();
  expect(rowText.split(name).length - 1).toBe(1);
}

test("thinking shares the terminal and file activity layout without a separate panel", async ({ page }) => {
  await openApp(page, "#session=A");
  await startTurn(page, "A", "Inspect the page");
  await emitAgentMessage(page, "A", {
    msg_id: "mixed-activity",
    parts: [
      { id: "terminal", type: "tool_call", tool_call: { tool_name: "bash", tool_call_id: "term", tool_call_status: 2, tool_call_args: "{}" } },
      { id: "file", type: "tool_call", tool_call: { tool_name: "read", tool_call_id: "read", tool_call_status: 2, tool_call_args: '{"file_path":"example.html"}' } },
      { id: "reasoning", type: "thinking", content: "正在检查动画的运动轨迹和页面布局。\n\n".repeat(12) },
    ],
  });
  const group = page.locator('[data-webui-assistant-body="mixed-activity"] .activity-group-items');
  const thinking = group.locator("[data-webui-thinking-block]");
  await expect(thinking).toBeVisible();
  await expect(thinking.getByRole("button", { name: "思考过程" })).toHaveAttribute("aria-expanded", "true");
  const rows = await group.locator(".webui-tool-row-summary").evaluateAll((nodes) => nodes.map((row) => {
    const label = row.querySelector(".webui-tool-label");
    const style = getComputedStyle(label);
    return {
      icon: row.querySelector(".webui-tool-icon").getBoundingClientRect().left,
      label: label.getBoundingClientRect().left,
      height: row.getBoundingClientRect().height,
      font: style.fontSize,
      color: style.color,
    };
  }));
  expect(rows).toHaveLength(3);
  expect(rows[2]).toEqual(rows[1]);
  expect(rows[2]).toEqual(rows[0]);
  await expect(thinking).toHaveCSS("background-color", "rgba(0, 0, 0, 0)");
  await expect(thinking).toHaveCSS("border-top-width", "0px");
  await group.screenshot({ path: test.info().outputPath("mixed-activity.png") });
});

test("tool rows keep description names, formatted results, and a distinct skill type", async ({ page }) => {
  const describedInput = { command: "printf synthetic", description: "运行合成终端任务" };
  const structured = { file_path: "synthetic/structured.json", meta: { alpha: 1, tags: ["a", "b"] } };
  const longResult = { content: "x".repeat(1980), nested: { alpha: 1, beta: ["a", "b"] } };
  const longPretty = JSON.stringify(longResult, null, 2);
  expect(longPretty.length).toBeGreaterThan(2000);
  await configureFixture(page, () => window.__fixture.setPage("A", {
    messages: [{
      msgId: "tool-rows-history",
      role: "assistant",
      msgContent: "Tool rows.",
      toolCalls: [
        {
          toolName: "bash",
          toolCallId: "bash-described",
          toolCallStatus: 2,
          toolCallArgs: JSON.stringify({ command: "printf synthetic", description: "运行合成终端任务" }),
          toolCallResultData: JSON.stringify({ file_path: "synthetic/structured.json", meta: { alpha: 1, tags: ["a", "b"] } }),
        },
        {
          toolName: "bash",
          toolCallId: "bash-fallback",
          toolCallStatus: 2,
          toolCallArgs: JSON.stringify({ command: "printf plain" }),
          toolCallResultData: "first line\n  indented line\n{plain: text}",
        },
        {
          toolName: "read",
          toolCallId: "read-long",
          toolCallStatus: 2,
          toolCallArgs: JSON.stringify({ file_path: "synthetic/long.json" }),
          toolCallResultData: JSON.stringify({ content: "x".repeat(1980), nested: { alpha: 1, beta: ["a", "b"] } }),
        },
        { toolName: "skill", toolCallId: "skill-name", toolCallStatus: 2, toolCallArgs: JSON.stringify({ name: "synthetic-skill" }), toolCallResultData: "Skill loaded." },
        { toolName: "read_skill", toolCallId: "read-skill", toolCallStatus: 2, toolCallArgs: JSON.stringify({ skillName: "camel-skill" }), toolCallResultData: "Skill loaded." },
        { toolName: "read_skill_file", toolCallId: "read-skill-file", toolCallStatus: 2, toolCallArgs: JSON.stringify({ skill_name: "snake-skill" }), toolCallResultData: "Skill loaded." },
        { toolName: "skill", toolCallId: "skill-alias", toolCallStatus: 2, toolCallArgs: JSON.stringify({ skill: "aliased-skill" }), toolCallResultData: "Skill loaded." },
        { toolName: "skill", toolCallId: "skill-missing", toolCallStatus: 2, toolCallArgs: "{}", toolCallResultData: "Skill missing." },
      ],
      timestamp: 1_700_000_000_020,
    }],
    hasMore: false,
  }));
  await openApp(page, "#session=A");
  const body = await openHistoryToolRows(page, "tool-rows-history");

  const bashRows = body.locator('[data-webui-tool-call="bash"]');
  await expect(bashRows).toHaveCount(2);
  await expect(bashRows.nth(0).locator(".webui-tool-label")).toHaveText("运行合成终端任务");
  await expect(bashRows.nth(1).locator(".webui-tool-label")).toHaveText("终端");

  const describedSections = await openToolRowAndReadSections(bashRows.nth(0));
  expect(describedSections.map((section) => section.label)).toEqual(["输入", "结果"]);
  expect(describedSections[0].value).toBe(JSON.stringify(describedInput, null, 2));
  expect(describedSections[1].value).toBe(JSON.stringify(structured, null, 2));
  await body.screenshot({ path: test.info().outputPath("tool-rows-description-result-skill.png"), animations: "disabled" });

  const plainSections = await openToolRowAndReadSections(bashRows.nth(1));
  expect(plainSections.map((section) => section.label)).toEqual(["输入", "结果"]);
  expect(plainSections[0].value).toBe(JSON.stringify({ command: "printf plain" }, null, 2));
  expect(plainSections[1].value).toBe("first line\n  indented line\n{plain: text}");

  const readRow = body.locator('[data-webui-tool-call="read"]');
  await expect(readRow.locator(".webui-tool-label")).toHaveText("读取文件");
  await expect(readRow.locator(".webui-tool-icon--file")).toHaveCount(1);
  await expect(readRow.locator(".webui-tool-resource-path")).toHaveText("long.json");
  const longSections = await openToolRowAndReadSections(readRow);
  expect(longSections.map((section) => section.label)).toEqual(["输入", "结果"]);
  expect(longSections[1].value.length).toBeGreaterThan(2000);
  expect(() => JSON.parse(longSections[1].value)).not.toThrow();
  expect(JSON.parse(longSections[1].value)).toEqual(longResult);
  expect(longSections[1].value).toBe(longPretty);
  // Closing and reopening mounts the details once and keeps the payload whole,
  // without the per-glyph reveal path used for short live text.
  await readRow.locator(".webui-tool-row-summary").click();
  await expect(readRow.locator(".webui-tool-detail")).toHaveCount(0);
  await readRow.locator(".webui-tool-row-summary").click();
  await expect(readRow.locator(".webui-tool-detail")).toBeVisible();
  await expect(readRow.locator(".webui-tool-detail-section").nth(1).locator("pre")).toHaveText(longPretty);
  await expect(readRow.locator(".webui-tool-detail-section pre [data-webui-reply-reveal]")).toHaveCount(0);

  const skillRows = body.locator('[data-webui-tool-call="skill"]');
  await expect(skillRows).toHaveCount(3);
  await expectSkillRow(skillRows.nth(0), "synthetic-skill");
  await expectSkillRow(skillRows.nth(1), "aliased-skill");
  await expect(skillRows.nth(2).locator(".webui-tool-label")).toHaveText("加载技能");
  await expect(skillRows.nth(2).locator(".webui-activity-resource-button")).toHaveCount(0);
  await expect(skillRows.nth(2).locator(".webui-tool-resource-path")).toHaveCount(0);
  const readSkillRow = body.locator('[data-webui-tool-call="read_skill"]');
  await expectSkillRow(readSkillRow, "camel-skill");
  const readSkillFileRow = body.locator('[data-webui-tool-call="read_skill_file"]');
  await expectSkillRow(readSkillFileRow, "snake-skill");

  for (const row of [skillRows.nth(0), skillRows.nth(1), skillRows.nth(2), readSkillRow, readSkillFileRow]) {
    await expect(row.locator(".webui-tool-icon--skill")).toHaveCount(1);
    await expect(row.locator(".webui-tool-icon--skill svg")).toHaveCount(1);
  }
  const skillMarkup = await skillRows.nth(0).locator(".webui-tool-icon--skill svg").innerHTML();
  const readMarkup = await readRow.locator(".webui-tool-icon--file svg").innerHTML();
  expect(skillMarkup).not.toBe(readMarkup);
});

test("a streaming assistant turn renders description and skill rows while live", async ({ page }) => {
  await openApp(page, "#session=A");
  await startTurn(page, "A", "Stream synthetic tool rows");
  await expect(liveIndicator(page)).toBeVisible();
  const streamedResult = { streamed: true, count: 2 };
  await emitAgentMessage(page, "A", {
    msg_id: "streaming-tool-rows",
    parts: [
      { id: "streaming-text", type: "text", content: "Synthetic streaming answer." },
      {
        id: "streaming-bash",
        type: "tool_call",
        tool_call: {
          tool_call_name: "bash",
          tool_call_id: "stream-bash",
          tool_call_status: 2,
          tool_call_args: JSON.stringify({ command: "printf streamed", description: "流式终端任务" }),
          tool_call_result_data: JSON.stringify(streamedResult),
        },
      },
      {
        id: "streaming-skill",
        type: "tool_call",
        tool_call: {
          tool_call_name: "skill",
          tool_call_id: "stream-skill-call",
          tool_call_status: 2,
          tool_call_args: JSON.stringify({ name: "stream-skill" }),
          tool_call_result_data: "Skill loaded.",
        },
      },
    ],
  });
  const body = page.locator('[data-webui-assistant-body="streaming-tool-rows"]');
  await expect(body).toContainText("Synthetic streaming answer.");
  const process = body.getByTestId("turn-process-trigger");
  if (await process.getAttribute("aria-expanded") === "false") await process.click();
  const group = body.locator(".activity-group-header");
  await expect(group).toBeVisible();
  if (await group.getAttribute("aria-expanded") === "false") await group.click();

  await expect(body.locator('[data-webui-tool-call="bash"] .webui-tool-label')).toHaveText("流式终端任务");
  const skillRow = body.locator('[data-webui-tool-call="skill"]');
  await expectSkillRow(skillRow, "stream-skill");
  await expect(skillRow.locator(".webui-tool-icon--skill")).toHaveCount(1);

  const bashSections = await openToolRowAndReadSections(body.locator('[data-webui-tool-call="bash"]'));
  expect(bashSections.map((section) => section.label)).toEqual(["输入", "结果"]);
  expect(bashSections[1].value).toBe(JSON.stringify(streamedResult, null, 2));
  await emitStream(page, "A", { dataJson: "[DONE]" });
  await expect(liveIndicator(page)).toHaveCount(0);
});

test("the same mixed activity stays ordered and keeps row state from live stream to history", async ({ page }) => {
  await openApp(page, "#session=A");
  await startTurn(page, "A", "Run the mixed synthetic activity");
  await expect(liveIndicator(page)).toBeVisible();
  const thinking = { id: "mixed-thinking", type: "thinking", content: "先检查综合活动。" };
  const inserted = {
    id: "mixed-bash-inserted",
    type: "tool_call",
    tool_call: {
      tool_call_name: "bash",
      tool_call_id: "call-bash-0",
      tool_call_status: 2,
      tool_call_args: JSON.stringify({ command: "printf inserted", description: "前插终端任务" }),
      tool_call_result_data: "inserted output",
    },
  };
  const described = {
    id: "mixed-bash-described",
    type: "tool_call",
    tool_call: {
      tool_call_name: "bash",
      tool_call_id: "call-bash-1",
      tool_call_status: 2,
      tool_call_args: JSON.stringify({ command: "echo synthetic", description: "运行合成检查" }),
      tool_call_result_data: JSON.stringify({ ok: true, lines: 2 }),
    },
  };
  const fallback = {
    id: "mixed-bash-fallback",
    type: "tool_call",
    tool_call: {
      tool_call_name: "bash",
      tool_call_id: "call-bash-2",
      tool_call_status: 2,
      tool_call_args: JSON.stringify({ command: "printf fallback" }),
      tool_call_result_data: "fallback output",
    },
  };
  const skill = {
    id: "mixed-skill",
    type: "tool_call",
    tool_call: {
      tool_call_name: "skill",
      tool_call_id: "call-skill-1",
      tool_call_status: 2,
      tool_call_args: JSON.stringify({ name: "code-review" }),
      tool_call_result_data: "# Skill: code-review",
    },
  };
  const read = {
    id: "mixed-read",
    type: "tool_call",
    tool_call: {
      tool_call_name: "read",
      tool_call_id: "call-read-1",
      tool_call_status: 2,
      tool_call_args: JSON.stringify({ file_path: "src/synthetic.txt" }),
      tool_call_result_data: "line one\nline two",
    },
  };
  const answer = { id: "mixed-answer", type: "text", content: "混合活动回答。" };
  await emitAgentMessage(page, "A", {
    msg_id: "mixed-live",
    parts: [thinking, described, fallback, skill, read, answer],
  });
  const body = await openHistoryToolRows(page, "mixed-live");
  await expect(body.locator("[data-webui-tool-call] .webui-tool-label")).toHaveText([
    "运行合成检查",
    "终端",
    "加载技能",
    "读取文件",
  ]);
  await expectSkillRow(body.locator('[data-webui-tool-call="skill"]'), "code-review");
  await expect(body.locator("[data-webui-thinking-block]")).toContainText("先检查综合活动。");
  await expect(body.locator(".activity-group-summary")).toHaveText("思考 1 次，执行 2 条命令，加载 1 个技能，查看 1 个文件");

  const describedRow = body.locator(".webui-tool-row").filter({ hasText: "运行合成检查" });
  await openToolRowAndReadSections(describedRow);
  await emitAgentMessage(page, "A", {
    msg_id: "mixed-live",
    parts: [thinking, inserted, described, fallback, skill, read, answer],
  });
  await expect(body.locator("[data-webui-tool-call] .webui-tool-label")).toHaveText([
    "前插终端任务",
    "运行合成检查",
    "终端",
    "加载技能",
    "读取文件",
  ]);
  await expectSkillRow(body.locator('[data-webui-tool-call="skill"]'), "code-review");
  await expect(body.locator(".activity-group-summary")).toHaveText("思考 1 次，执行 3 条命令，加载 1 个技能，查看 1 个文件");
  // The inserted row shifts indexes, but the expanded row keeps its own state
  // because row identity is the message + call id.
  await expect(describedRow.locator(".webui-tool-detail")).toBeVisible();
  await expect(body.locator(".webui-tool-row").filter({ hasText: "前插终端任务" }).locator(".webui-tool-detail")).toHaveCount(0);

  const historyTools = [
    {
      toolName: "bash",
      toolCallId: "call-bash-0",
      toolCallStatus: 2,
      toolCallArgs: JSON.stringify({ command: "printf inserted", description: "前插终端任务" }),
      toolCallResultData: "inserted output",
    },
    {
      toolName: "bash",
      toolCallId: "call-bash-1",
      toolCallStatus: 2,
      toolCallArgs: JSON.stringify({ command: "echo synthetic", description: "运行合成检查" }),
      toolCallResultData: JSON.stringify({ ok: true, lines: 2 }),
    },
    {
      toolName: "bash",
      toolCallId: "call-bash-2",
      toolCallStatus: 2,
      toolCallArgs: JSON.stringify({ command: "printf fallback" }),
      toolCallResultData: "fallback output",
    },
    {
      toolName: "skill",
      toolCallId: "call-skill-1",
      toolCallStatus: 2,
      toolCallArgs: JSON.stringify({ name: "code-review" }),
      toolCallResultData: "# Skill: code-review",
    },
    {
      toolName: "read",
      toolCallId: "call-read-1",
      toolCallStatus: 2,
      toolCallArgs: JSON.stringify({ file_path: "src/synthetic.txt" }),
      toolCallResultData: "line one\nline two",
    },
  ];
  await page.evaluate((tools) => window.__fixture.setPage("A", {
    messages: [{
      msgId: "mixed-live",
      role: "assistant",
      msgContent: "混合活动回答。",
      thinkingContent: "先检查综合活动。",
      toolCalls: tools,
      timestamp: 1_700_000_000_030,
    }],
    hasMore: false,
  }), historyTools);
  const readsBefore = await requestCount(page, "getMessages");
  await emitStream(page, "A", { dataJson: "[DONE]" });
  await expect.poll(() => requestCount(page, "getMessages")).toBeGreaterThan(readsBefore);
  const process = body.getByTestId("turn-process-trigger");
  if (await process.getAttribute("aria-expanded") === "false") await process.click();
  const group = body.locator(".activity-group-header");
  if (await group.getAttribute("aria-expanded") === "false") await group.click();
  await expect(body.locator("[data-webui-tool-call] .webui-tool-label")).toHaveText([
    "前插终端任务",
    "运行合成检查",
    "终端",
    "加载技能",
    "读取文件",
  ]);
  await expectSkillRow(body.locator('[data-webui-tool-call="skill"]'), "code-review");
  await expect(body.locator(".activity-group-summary")).toHaveText("思考 1 次，执行 3 条命令，加载 1 个技能，查看 1 个文件");
  await expect(body.locator(".webui-tool-row").filter({ hasText: "运行合成检查" }).locator(".webui-tool-detail")).toBeVisible();
});

test("activity details format structured errors and redact credential payloads", async ({ page }) => {
  await configureFixture(page, () => window.__fixture.setPage("A", {
    messages: [{
      msgId: "details-security-history",
      role: "assistant",
      msgContent: "Details and credentials.",
      toolCalls: [
        {
          toolName: "bash",
          toolCallId: "bash-error",
          toolCallStatus: 3,
          toolCallArgs: JSON.stringify({ command: "exit 1" }),
          error: JSON.stringify({ code: "E_SYNTH", message: "合成失败" }),
        },
        {
          toolName: "secret",
          toolCallId: "secret-redacted",
          toolCallStatus: 2,
          toolCallArgs: JSON.stringify({
            operation: "create",
            name: "synthetic-key",
            value: "sk-synthetic-secret-12345",
            nested: { token: "tok-synthetic-98765" },
          }),
          toolCallResultData: "stored sk-synthetic-secret-12345",
        },
      ],
      timestamp: 1_700_000_000_031,
    }],
    hasMore: false,
  }));
  await openApp(page, "#session=A");
  const body = await openHistoryToolRows(page, "details-security-history");
  const errorRow = body.locator('[data-webui-tool-call="bash"]');
  const errorSections = await openToolRowAndReadSections(errorRow);
  expect(errorSections.map((section) => section.label)).toEqual(["输入", "错误"]);
  expect(errorSections[0].value).toBe(JSON.stringify({ command: "exit 1" }, null, 2));
  expect(errorSections[1].value).toBe(JSON.stringify({ code: "E_SYNTH", message: "合成失败" }, null, 2));
  await expect(errorRow.locator(".webui-tool-detail-label.is-error")).toHaveText("错误");

  const secretRow = body.locator('[data-webui-tool-call="secret"]');
  await secretRow.locator(".webui-tool-row-summary").click();
  await expect(secretRow).toBeVisible();
  const secretText = await body.innerText();
  expect(secretText).not.toContain("sk-synthetic-secret-12345");
  expect(secretText).not.toContain("tok-synthetic-98765");
  await expect(secretRow).toContainText(/隐藏|脱敏|敏感|省略|redact/iu);
});

test("file, directory, diff, and multi-result resources open their workspace targets", async ({ page }) => {
  await stageHistoryToolPage(page, "workspace-resource-history", [
    {
      toolName: "read",
      toolCallId: "resource-read",
      toolCallStatus: 2,
      toolCallArgs: JSON.stringify({ file_path: "src/synthetic.txt", offset: 12, limit: 3 }),
      toolCallResultData: "line 12\nline 13\nline 14",
    },
    {
      toolName: "edit_file",
      toolCallId: "resource-edit",
      toolCallStatus: 2,
      toolCallArgs: JSON.stringify({ file_path: "src/synthetic.ts" }),
      toolCallResultData: "edited",
    },
    {
      toolName: "ls",
      toolCallId: "resource-ls",
      toolCallStatus: 2,
      toolCallArgs: JSON.stringify({ path: "src/synthetic-dir" }),
      toolCallResultData: "a.ts\nb.ts",
    },
    {
      toolName: "grep",
      toolCallId: "resource-grep",
      toolCallStatus: 2,
      toolCallArgs: JSON.stringify({ pattern: "synthetic" }),
      toolCallResultData: JSON.stringify({
        files: [{ path: "src/a.ts", line: 3 }, { path: "src/b.ts", line: 8 }],
      }),
    },
  ]);
  await openApp(page, "#session=A");
  await page.evaluate(() => {
    window.__fixture.setResponse("readWorkspaceFile", {
      type: "text",
      content: Array.from({ length: 20 }, (_, index) => `line ${index + 1}`).join("\n"),
      mimeType: "text/plain; charset=utf-8",
    });
    window.__fixture.setWorkspaceReview(
      {
        repositoryId: "repo-1",
        reviewSnapshotId: "snap-resource",
        files: [{ fileId: "src/synthetic.ts", path: "src/synthetic.ts", status: "modified", additions: 1, deletions: 0 }],
        totals: { files: 1, additions: 1, deletions: 0 },
      },
      [{
        fileId: "src/synthetic.ts",
        diff: {
          type: "text",
          diff: "diff --git a/src/synthetic.ts b/src/synthetic.ts\n--- a/src/synthetic.ts\n+++ b/src/synthetic.ts\n@@ -0,0 +1 @@\n+const synthetic = 1;",
        },
      }],
    );
  });
  const body = await openHistoryToolRows(page, "workspace-resource-history");
  const preview = page.getByTestId("workspace-file-preview");
  const panel = page.getByTestId("workspace-panel");

  const readRow = body.locator('[data-webui-tool-call="read"]');
  const readSummary = readRow.locator(".webui-tool-row-summary");
  const readResource = readRow.locator(".webui-activity-resource-button");
  await expect(readResource).toHaveText("synthetic.txt");
  const structure = await readRow.evaluate((row) => {
    const summary = row.querySelector(".webui-tool-row-summary");
    const resource = row.querySelector(".webui-activity-resource-button");
    return {
      summaryTag: summary?.tagName ?? null,
      resourceTag: resource?.tagName ?? null,
      sameParent: summary?.parentElement === resource?.parentElement,
      nested: Boolean(summary && resource && (summary.contains(resource) || resource.contains(summary))),
    };
  });
  expect(structure).toEqual({ summaryTag: "BUTTON", resourceTag: "BUTTON", sameParent: true, nested: false });
  await expect(readSummary).toHaveAttribute("aria-expanded", "false");
  await readResource.focus();
  await page.keyboard.press("Enter");
  await expect(panel).toBeVisible();
  await expect(preview).toHaveAttribute("data-file-path", "src/synthetic.txt");
  await expect(preview.locator('.webui-file-code-line[data-line="12"]')).toHaveClass(/webui-file-preview-line-active/);
  await expect(preview.locator('.webui-file-code-line[data-line="14"]')).toHaveClass(/webui-file-preview-line-active/);
  await expect(preview.locator('.webui-file-code-line[data-line="11"]')).not.toHaveClass(/webui-file-preview-line-active/);
  await expect(preview.locator('[data-scroll-target-line="true"]')).toHaveAttribute("data-line", "12");
  await expect(readSummary).toHaveAttribute("aria-expanded", "false");
  const readRequests = await page.evaluate(() => window.__fixture.requests.filter((request) => request.operation === "readWorkspaceFile").map((request) => request.body));
  expect(readRequests.at(-1)).toMatchObject({ workspaceDir: "/synthetic/workspace", path: "src/synthetic.txt" });

  const editRow = body.locator('[data-webui-tool-call="edit_file"]');
  const editResource = editRow.locator(".webui-activity-resource-button");
  await expect(editResource).toHaveText("synthetic.ts");
  await editResource.click();
  await expect(panel).toHaveAttribute("data-active-tab", "review");
  await expect(page.getByTestId("workspace-review")).toBeVisible();
  await expect(page.locator('.webui-turn-review-file-heading[aria-current="true"]')).toContainText("synthetic.ts");
  await expect(editRow.locator(".webui-tool-row-summary")).toHaveAttribute("aria-expanded", "false");

  const lsRow = body.locator('[data-webui-tool-call="ls"]');
  const lsResource = lsRow.locator(".webui-activity-resource-button");
  await expect(lsResource).toHaveText("synthetic-dir");
  await lsResource.focus();
  await page.keyboard.press("Space");
  await expect(panel).toHaveAttribute("data-active-tab", "files");
  await expect(lsRow.locator(".webui-tool-row-summary")).toHaveAttribute("aria-expanded", "false");

  const grepRow = body.locator('[data-webui-tool-call="grep"]');
  await expect(grepRow.locator(".webui-activity-row-head .webui-activity-resource-button")).toHaveCount(0);
  const grepSummary = grepRow.locator(".webui-tool-row-summary");
  await expect(grepSummary).toHaveAttribute("aria-expanded", "false");
  await grepSummary.click();
  await expect(grepSummary).toHaveAttribute("aria-expanded", "true");
  const searchResources = grepRow.locator('[data-webui-activity-resource-list] .webui-activity-resource-button');
  await expect(searchResources).toHaveText(["a.ts", "b.ts"]);
  await searchResources.nth(1).click();
  await expect(preview).toHaveAttribute("data-file-path", "src/b.ts");
  await expect(preview.locator('.webui-file-code-line[data-line="8"]')).toHaveClass(/webui-file-preview-line-active/);
  await expect(grepSummary).toHaveAttribute("aria-expanded", "true");
  await searchResources.nth(0).click();
  await expect(preview).toHaveAttribute("data-file-path", "src/a.ts");
  await expect(preview.locator('.webui-file-code-line[data-line="3"]')).toHaveClass(/webui-file-preview-line-active/);
  await expect(grepSummary).toHaveAttribute("aria-expanded", "true");
});

test("resource actions stay bound to their own session and message identity", async ({ page }) => {
  await configureFixture(page, () => {
    window.__fixture.setSessions([
      { sessionId: "A", agentName: "synthetic-A", title: "Synthetic session A", createdAt: 1_700_000_000_000, updatedAt: 1_700_000_000_001, workspaceDir: "/synthetic/workspace-a" },
      { sessionId: "B", agentName: "synthetic-B", title: "Synthetic session B", createdAt: 1_700_000_000_000, updatedAt: 1_700_000_000_002, workspaceDir: "/synthetic/workspace-b" },
    ]);
    window.__fixture.setTree({
      sessions: [
        {
          session: { sessionId: "A", agentName: "synthetic-A", title: "Synthetic session A", createdAt: 1_700_000_000_000, updatedAt: 1_700_000_000_001, workspaceDir: "/synthetic/workspace-a" },
          childSessions: [],
        },
        {
          session: { sessionId: "B", agentName: "synthetic-B", title: "Synthetic session B", createdAt: 1_700_000_000_000, updatedAt: 1_700_000_000_002, workspaceDir: "/synthetic/workspace-b" },
          childSessions: [],
        },
      ],
      hasMore: false,
    });
    window.__fixture.setPage("A", {
      messages: [{
        msgId: "isolation-a",
        role: "assistant",
        msgContent: "Session A resource.",
        toolCalls: [{
          toolName: "read",
          toolCallId: "shared-read",
          toolCallStatus: 2,
          toolCallArgs: JSON.stringify({ file_path: "src/from-a.txt" }),
          toolCallResultData: "A content",
        }],
        timestamp: 1_700_000_000_060,
      }],
      hasMore: false,
    });
    window.__fixture.setPage("B", {
      messages: [{
        msgId: "isolation-b",
        role: "assistant",
        msgContent: "Session B resource.",
        toolCalls: [{
          toolName: "read",
          toolCallId: "shared-read",
          toolCallStatus: 2,
          toolCallArgs: JSON.stringify({ file_path: "src/from-b.txt" }),
          toolCallResultData: "B content",
        }],
        timestamp: 1_700_000_000_061,
      }],
      hasMore: false,
    });
  });
  await openApp(page, "#session=A");
  await page.evaluate(() => window.__fixture.setResponse("readWorkspaceFile", {
    type: "text",
    content: "synthetic content",
    mimeType: "text/plain; charset=utf-8",
  }));
  const preview = page.getByTestId("workspace-file-preview");
  const bodyA = await openHistoryToolRows(page, "isolation-a");
  const rowA = bodyA.locator('[data-webui-tool-call="read"]');
  await expect(rowA.locator(".webui-tool-row-summary")).toHaveAttribute("aria-expanded", "false");
  await rowA.locator(".webui-activity-resource-button").click();
  await expect(preview).toHaveAttribute("data-file-path", "src/from-a.txt");
  const requestA = await page.evaluate(() => window.__fixture.requests.filter((request) => request.operation === "readWorkspaceFile").at(-1)?.body);
  expect(requestA).toMatchObject({ workspaceDir: "/synthetic/workspace-a", path: "src/from-a.txt" });

  await switchSession(page, "B");
  await expect(page.locator('[data-webui-transcript="B"]')).toBeVisible();
  const bodyB = await openHistoryToolRows(page, "isolation-b");
  const rowB = bodyB.locator('[data-webui-tool-call="read"]');
  await expect(rowB.locator(".webui-tool-row-summary")).toHaveAttribute("aria-expanded", "false");
  await expect(rowB.locator(".webui-tool-detail")).toHaveCount(0);
  await rowB.locator(".webui-activity-resource-button").click();
  await expect(preview).toHaveAttribute("data-file-path", "src/from-b.txt");
  const requestB = await page.evaluate(() => window.__fixture.requests.filter((request) => request.operation === "readWorkspaceFile").at(-1)?.body);
  expect(requestB).toMatchObject({ workspaceDir: "/synthetic/workspace-b", path: "src/from-b.txt" });
  await expect(rowB.locator(".webui-tool-row-summary")).toHaveAttribute("aria-expanded", "false");
});

test("unsafe resource data stays readable without acting, and a blocked external link can be retried", async ({ page }) => {
  await stageHistoryToolPage(page, "unsafe-resource-history", [
    {
      toolName: "web_fetch",
      toolCallId: "url-safe",
      toolCallStatus: 2,
      toolCallArgs: JSON.stringify({ url: "https://example.invalid/synthetic-page" }),
      toolCallResultData: "ok",
    },
    {
      toolName: "web_fetch",
      toolCallId: "url-javascript",
      toolCallStatus: 2,
      toolCallArgs: JSON.stringify({ url: "javascript:alert(1)" }),
      toolCallResultData: "ok",
    },
    {
      toolName: "web_fetch",
      toolCallId: "url-credentials",
      toolCallStatus: 2,
      toolCallArgs: JSON.stringify({ url: "https://user:pass@example.invalid/private" }),
      toolCallResultData: "ok",
    },
    {
      toolName: "web_fetch",
      toolCallId: "url-file",
      toolCallStatus: 2,
      toolCallArgs: JSON.stringify({ url: "file:///etc/passwd" }),
      toolCallResultData: "ok",
    },
    {
      toolName: "read",
      toolCallId: "path-escape",
      toolCallStatus: 2,
      toolCallArgs: JSON.stringify({ file_path: "../outside.txt" }),
      toolCallResultData: "outside",
    },
    {
      toolName: "task",
      toolCallId: "session-missing",
      toolCallStatus: 2,
      toolCallArgs: JSON.stringify({ description: "委派不存在会话", sub_session_id: "missing-session" }),
      toolCallResultData: "{}",
    },
  ]);
  await openApp(page, "#session=A");
  const body = await openHistoryToolRows(page, "unsafe-resource-history");
  const fetchRows = body.locator('[data-webui-tool-call="web_fetch"]');
  await expect(fetchRows).toHaveCount(4);
  const safeResource = fetchRows.nth(0).locator(".webui-activity-resource-button");
  await expect(safeResource).toHaveText("https://example.invalid/synthetic-page");
  await expect(fetchRows.nth(1).locator(".webui-activity-resource-button")).toHaveCount(0);
  await expect(fetchRows.nth(2).locator(".webui-activity-resource-button")).toHaveCount(0);
  await expect(fetchRows.nth(2).locator(".webui-tool-resource-path")).toBeVisible();
  await expect(fetchRows.nth(3).locator(".webui-activity-resource-button")).toHaveCount(0);

  const escapeRow = body.locator('[data-webui-tool-call="read"]');
  await expect(escapeRow.locator(".webui-activity-resource-button")).toHaveCount(0);
  await expect(escapeRow.locator(".webui-tool-resource-path")).toBeVisible();
  const missingSessionRow = body.locator('[data-webui-tool-call="task"]');
  await expect(missingSessionRow.locator(".webui-activity-resource-button")).toHaveCount(0);

  await page.evaluate(() => {
    window.__activityOpened = [];
    window.open = () => null;
  });
  await safeResource.click();
  await expect(page.getByTestId("activity-resource-open-failed")).toBeVisible();
  await expect(safeResource).toBeEnabled();
  await expect(fetchRows.nth(0).locator(".webui-tool-row-summary")).toHaveAttribute("aria-expanded", "false");
  await page.evaluate(() => {
    window.open = () => {
      const handle = { opener: "not-null", location: { href: "" } };
      window.__activityOpened.push(handle);
      return handle;
    };
  });
  await safeResource.click();
  await expect.poll(() => page.evaluate(() => window.__activityOpened.length)).toBe(1);
  expect(await page.evaluate(() => ({
    href: window.__activityOpened[0].location.href,
    opener: window.__activityOpened[0].opener,
  }))).toEqual({ href: "https://example.invalid/synthetic-page", opener: null });
  expect(await page.evaluate(() => window.location.hash)).toBe("#session=A");
  expect(await page.evaluate(() => window.__fixture.requests.some((request) => request.operation === "readWorkspaceFile"))).toBe(false);
});

test("session and skill resources open their owners and return to the conversation", async ({ page }) => {
  await configureFixture(page, () => {
    window.__fixture.setPage("A", {
      messages: [{
        msgId: "owner-resource-history",
        role: "assistant",
        msgContent: "Resource owners.",
        toolCalls: [
          {
            toolName: "task",
            toolCallId: "resource-session",
            toolCallStatus: 2,
            toolCallArgs: JSON.stringify({ description: "委派合成会话", sub_session_id: "C", agent_name: "子任务 C" }),
            toolCallResultData: "{}",
          },
          {
            toolName: "skill",
            toolCallId: "resource-skill",
            toolCallStatus: 2,
            toolCallArgs: JSON.stringify({ name: "code-review" }),
            toolCallResultData: "# Skill: code-review",
          },
        ],
        timestamp: 1_700_000_000_070,
      }],
      hasMore: false,
    });
    window.__fixture.setPage("C", {
      messages: [{ msgId: "child-session-answer", role: "assistant", msgContent: "Child synthetic answer." }],
      hasMore: false,
    });
  });
  await openApp(page, "#session=A");
  await page.evaluate(() => window.__fixture.setPluginManagementResult("getSkill", {
    content: "# Synthetic Skill\n\nSynthetic skill body.",
  }));
  await expect.poll(() => page.evaluate(() => window.__fixture.requests.some((request) => request.operation === "getSessionTree"))).toBe(true);
  let body = await openHistoryToolRows(page, "owner-resource-history");
  const sessionResource = body.locator('[data-webui-tool-call="task"] .webui-activity-resource-button');
  await expect(sessionResource).toHaveText("子任务 C");
  await sessionResource.click();
  await expect.poll(() => page.evaluate(() => window.location.hash)).toBe("#session=C");
  await expect(page.locator('[data-webui-transcript="C"]')).toBeVisible();
  await expect(page.locator('[data-webui-transcript="C"]')).toContainText("Child synthetic answer.");
  await activateRailSessionLink(page, "A");
  await expect.poll(() => page.evaluate(() => window.location.hash)).toBe("#session=A");
  await expect(page.locator('[data-webui-transcript="A"]')).toBeVisible();

  body = await openHistoryToolRows(page, "owner-resource-history");
  const skillRow = body.locator('[data-webui-tool-call="skill"]');
  await expectSkillRow(skillRow, "code-review");
  const skillResource = skillRow.locator(".webui-activity-resource-button");
  await skillResource.click();
  await expect(page.getByTestId("plugin-management")).toBeVisible();
  const skillDialog = page.getByTestId("plugin-skill-detail-dialog");
  await expect(skillDialog).toBeVisible();
  await expect(skillDialog.getByTestId("plugin-skill-detail-preview")).toContainText("Synthetic skill body.");
  const skillRequests = await page.evaluate(() => window.__fixture.requests
    .filter((request) => request.operation === "pluginManagement" && request.body?.action === "getSkill")
    .map((request) => request.body));
  expect(skillRequests.at(-1)).toMatchObject({ action: "getSkill", input: { skillName: "code-review" } });
});

test("plugin, schedule, and space resources open their existing owners", async ({ page }) => {
  await stageHistoryToolPage(page, "shell-owner-history", [
    {
      toolName: "request_plugin",
      toolCallId: "resource-plugin",
      toolCallStatus: 2,
      toolCallArgs: JSON.stringify({ plugin_name: "fixture-plugin", display_name: "Synthetic Plugin" }),
      toolCallResultData: "{}",
    },
    {
      toolName: "cron_read",
      toolCallId: "resource-cron",
      toolCallStatus: 2,
      toolCallArgs: JSON.stringify({ cron_id: "cron-fixture-held" }),
      toolCallResultData: JSON.stringify({ cron_id: "cron-fixture-held", cron_name: "队列摘要" }),
    },
    {
      toolName: "space_list",
      toolCallId: "resource-space",
      toolCallStatus: 2,
      toolCallArgs: JSON.stringify({ node_id: "folder-docs" }),
      toolCallResultData: JSON.stringify({ items: [{ node_id: "folder-docs", name: "Docs", type: "folder", path: "/Docs/" }] }),
    },
  ]);
  await openApp(page, "#session=A");
  await page.evaluate(() => {
    window.__fixture.setPluginManagementResult("getMarketplacePlugin", {
      plugin: {
        summary: {
          name: "fixture-plugin",
          display_name: "Synthetic Plugin",
          author: "Synthetic",
          description: "Synthetic plugin details",
          install_exists: false,
          enabled: false,
          capabilities: { app_count: 0, mcp_server_count: 0, skill_count: 0 },
        },
        apps: [],
        mcp_servers: [],
        skills: [],
        showcase_config: { items: [] },
      },
    });
    window.__fixture.setResponse("space", {
      action: "stat",
      node: { nodeId: "folder-docs", path: "/Docs/", name: "Docs", type: "folder", updatedAt: 1_700_000_000_000, readonly: false, favorited: false },
    });
  });
  let body = await openHistoryToolRows(page, "shell-owner-history");

  const pluginResource = body.locator('[data-webui-tool-call="request_plugin"] .webui-activity-resource-button');
  await expect(pluginResource).toHaveText("Synthetic Plugin");
  await pluginResource.click();
  await expect(page.getByTestId("plugin-management")).toBeVisible();
  const pluginDialog = page.getByTestId("plugin-detail-dialog");
  await expect(pluginDialog).toBeVisible();
  await expect(pluginDialog).toContainText("Synthetic Plugin");
  const pluginRequests = await page.evaluate(() => window.__fixture.requests
    .filter((request) => request.operation === "pluginManagement" && request.body?.action === "getMarketplacePlugin")
    .map((request) => request.body));
  expect(pluginRequests.at(-1)).toMatchObject({ action: "getMarketplacePlugin", input: { pluginName: "fixture-plugin" } });
  await page.keyboard.press("Escape");
  await expect(pluginDialog).toBeHidden();

  await activateRailSessionLink(page, "A");
  await expect(page.locator('[data-webui-transcript="A"]')).toBeVisible();
  body = await openHistoryToolRows(page, "shell-owner-history");
  const cronResource = body.locator('[data-webui-tool-call="cron_read"] .webui-activity-resource-button');
  await expect(cronResource).toHaveText("队列摘要");
  await cronResource.click();
  await expect(page.locator('[data-webui-component="scheduling-panel"]')).toBeVisible();
  await expect(page.locator('[data-webui-scheduling-detail="cron-fixture-held"]')).toBeVisible();

  await activateRailSessionLink(page, "A");
  await expect(page.locator('[data-webui-transcript="A"]')).toBeVisible();
  body = await openHistoryToolRows(page, "shell-owner-history");
  const spaceResource = body.locator('[data-webui-tool-call="space_list"] .webui-activity-resource-button');
  await expect(spaceResource).toHaveText("Docs");
  await spaceResource.click();
  await expect(page.getByTestId("space-page")).toBeVisible();
  const spaceRequests = await page.evaluate(() => window.__fixture.requests
    .filter((request) => request.operation === "space" && request.body?.action === "stat")
    .map((request) => request.body));
  expect(spaceRequests.at(-1)).toMatchObject({ action: "stat", nodeId: "folder-docs" });
});

test("miniapp and browser resources open their existing targets", async ({ page }) => {
  await configureFixture(page, () => {
    window.__fixture.setBrowserTabs([
      { id: "tab-1", title: "Person page", url: "https://person.test/" },
      { id: "tab-2", title: "Agent page", url: "https://agent.test/", selected: true },
    ]);
    window.__fixture.setPage("A", {
      messages: [{
        msgId: "apps-browser-resource-history",
        role: "assistant",
        msgContent: "Apps and browser resources.",
        toolCalls: [
          {
            toolName: "miniapp",
            toolCallId: "resource-miniapp",
            toolCallStatus: 2,
            toolCallArgs: JSON.stringify({ miniappId: "demo.nodes", displayName: "节点画布" }),
            toolCallResultData: "{}",
          },
          {
            toolName: "mcp_browser",
            toolCallId: "resource-browser",
            toolCallStatus: 2,
            toolCallArgs: JSON.stringify({ targetId: "tab-2", title: "Agent page" }),
            toolCallResultData: "{}",
          },
        ],
        timestamp: 1_700_000_000_080,
      }],
      hasMore: false,
    });
  });
  await openApp(page, "#session=A");
  await page.evaluate(() => {
    window.__fixture.setResponse("listMiniApps", {
      miniApps: [{
        pluginId: "demo.nodes",
        displayName: "节点画布",
        description: "Synthetic app",
        source: "local",
        runtime: { kind: "process", status: "stopped" },
      }],
    });
    window.__miniappOpened = [];
    window.open = (href, name) => {
      window.__miniappOpened.push({ href, name });
      return { opener: null, location: { href: "" } };
    };
  });
  const body = await openHistoryToolRows(page, "apps-browser-resource-history");
  const miniappResource = body.locator('[data-webui-tool-call="miniapp"] .webui-activity-resource-button');
  await expect(miniappResource).toHaveText("节点画布");
  await miniappResource.click();
  await expect.poll(() => page.evaluate(() => window.__miniappOpened.length)).toBe(1);
  const opened = await page.evaluate(() => window.__miniappOpened[0]);
  const openedUrl = new URL(opened.href, page.url());
  expect(openedUrl.pathname).toBe("/miniapp");
  expect(openedUrl.searchParams.get("plugin")).toBe("demo.nodes");
  expect(openedUrl.searchParams.get("session")).toBe("A");

  await page.getByTestId("workspace-panel-controls").getByRole("button", { name: "浏览器" }).click();
  await expect(page.getByTestId("workspace-panel")).toBeVisible();
  await expect(page.getByRole("tab", { name: "Person page" })).toBeVisible();
  await page.getByRole("tab", { name: "Person page" }).click();
  await expect(page.getByTestId("browser-toolbar-url")).toHaveValue("https://person.test/");
  const browserResource = body.locator('[data-webui-tool-call="mcp_browser"] .webui-activity-resource-button');
  await expect(browserResource).toHaveText("Agent page");
  await browserResource.click();
  await expect(page.getByTestId("browser-toolbar-url")).toHaveValue("https://agent.test/");
  await expect(body.locator('[data-webui-tool-call="mcp_browser"] .webui-tool-row-summary')).toHaveAttribute("aria-expanded", "false");
});

test("real history keeps a task navigable when its lifecycle fact arrives before the task", async ({ page }) => {
  await configureFixture(page, () => {
    window.__fixture.setPage("A", {
      messages: [
        {
          msgId: "subagent-fact-before-task",
          role: "assistant",
          msgType: 3,
          msgContent: JSON.stringify({
            eventType: "subagent.execution",
            parent_session_id: "A",
            child_session_id: "C",
            turn_id: "child-turn-history",
            agent_name: "子任务 C",
            status: "failed",
          }),
          timestamp: 1_700_000_000_081,
        },
        {
          msgId: "real-history-task",
          role: "assistant",
          msgContent: "Task result.",
          toolCalls: [{
            toolName: "task",
            toolCallId: "call-history-task",
            toolCallStatus: 2,
            toolCallArgs: JSON.stringify({
              description: "委派真实历史子任务",
              agent_name: "子任务 C",
            }),
            toolCallResultData: JSON.stringify({
              content: [{
                type: "text",
                text: '<task_error task_id="task-history" session_id="C">任务失败</task_error>',
              }],
            }),
          }],
          timestamp: 1_700_000_000_082,
        },
      ],
      hasMore: false,
    });
    window.__fixture.setPage("C", {
      messages: [{ msgId: "history-child-answer", role: "assistant", msgContent: "子任务真实历史回答。" }],
      hasMore: false,
    });
  });
  await openApp(page, "#session=A");
  const body = await openHistoryToolRows(page, "real-history-task");
  await expect(body).not.toContainText("subagent.execution");
  await expect(body).not.toContainText("parent_session_id");
  const taskRow = body.locator('[data-webui-tool-call="task"]');
  await expect(taskRow).toHaveAttribute("data-webui-tool-status", "error");
  await expect(taskRow.locator(".webui-tool-label")).toHaveText("委派真实历史子任务 · 失败");
  const childResource = taskRow.locator(".webui-activity-resource-button");
  await expect(childResource).toHaveText("子任务 C");
  await childResource.click();
  await expect.poll(() => page.evaluate(() => window.location.hash)).toBe("#session=C");
  await expect(page.locator('[data-webui-transcript="C"]')).toContainText("子任务真实历史回答。");
});

test("new answer parts and delivered cards enter once without replaying the earlier answer", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await openApp(page);
  await startTurn(page, "A", "Deliver two parts");
  const parts = [
    { id: "thought", type: "thinking", content: "检查文件。" },
    { id: "first", type: "text", content: "第一段。" },
  ];
  const update = () => emitAgentMessage(page, "A", { msg_id: "multiple", parts });
  await update();
  const body = page.locator('[data-webui-assistant-body="multiple"]');
  const answers = body.locator('[data-webui-message-kind="assistant"]');
  await expect(answers.first()).toHaveText("第一段。");
  await expect(answers.first().locator("[data-webui-reply-reveal]")).toHaveCount(0);
  parts.push({ id: "second", type: "text", content: '第二段。<deliver-assets><media src="/synthetic/sample.md" /></deliver-assets>' });
  await update();
  await expect(answers.last()).toHaveText("第二段。");
  await expect(answers.last().locator("[data-webui-reply-reveal]").first()).toBeAttached();
  await expect(answers.first().locator("[data-webui-reply-reveal]")).toHaveCount(0);
  await expect(body.getByTestId("delivered-assets-list")).toHaveCSS("animation-name", "webui-markdown-reveal-fade");
  await emitStream(page, "A", { dataJson: "[DONE]" });
  await expect(body.getByTestId("delivered-assets-list")).toHaveCSS("animation-name", "none");
});

test("a goal update does not duplicate its persisted goal message", async ({ page }) => {
  await configureFixture(page, () => window.__fixture.setPage("A", {
    messages: [{
      msgId: "persisted-goal-entry",
      role: "user",
      msgContent: "Keep this goal active.",
      source: "thread-goal",
      timestamp: 1_700_000_000_006,
    }],
    hasMore: false,
  }));
  await openApp(page, "#session=A");
  await expect(page.locator('[data-webui-goal-message="true"]')).toHaveCount(1);
  await expect.poll(() => page.evaluate(() => window.__fixture.requests.some(
    (request) => request.operation === "watchEvents",
  ))).toBe(true);
  const goalEntry = page.locator('[data-webui-goal-message="true"]');

  await page.evaluate(() => window.__fixture.emitEvent({
    type: "thread_goal.updated",
    payload: {
      goal: {
        sessionId: "A",
        goalId: "goal-1",
        objective: "Keep this goal active.",
        status: "active",
        tokensUsed: 1,
        turnsUsed: 1,
        timeUsedSeconds: 1,
        updatedAt: 1_700_000_000_007,
      },
    },
    timestamp: 1_700_000_000_007,
    source: "synthetic",
  }));

  await expect(goalEntry).toHaveCount(1);
  await expect(goalEntry).toHaveAttribute("data-message-id", "persisted-goal-entry");
});

test("assistant image attachments use the shared button feedback motion", async ({ page }) => {
  await configureFixture(page, () => window.__fixture.setPage("A", {
    messages: [{
      msgId: "assistant-attachment-motion",
      role: "assistant",
      msgContent: "Synthetic image attachment",
      attachments: [{
        id: "attachment-image-motion",
        type: "image",
        file_name: "pixel.png",
        src: "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
      }],
      timestamp: 1_700_000_000_006,
    }],
    hasMore: false,
  }));
  await page.goto("/#session=A");
  await page.emulateMedia({ reducedMotion: "no-preference" });

  const attachment = page.getByTestId("message-attachment-image");
  await expect(attachment).toBeVisible();
  await expect(attachment).toHaveRole("button");
  await expect(attachment).toHaveClass(/webui-motion-feedback/u);
  expect(await attachment.evaluate((element) => getComputedStyle(element).transitionDuration)).toBe("0.12s");
  const idleBackground = await attachment.evaluate((element) => getComputedStyle(element).backgroundColor);
  await attachment.hover();
  await expect.poll(() => attachment.evaluate((element) => getComputedStyle(element).backgroundColor))
    .not.toBe(idleBackground);
});

test("assistant copy and feedback controls update the selected message", async ({ page }) => {
  await configureFixture(page, () => window.__fixture.setPage("A", {
    messages: [{
      msgId: "assistant-actions-synthetic",
      role: "assistant",
      msgContent: "Synthetic assistant copy payload",
      timestamp: 1_700_000_000_003,
    }],
    hasMore: false,
  }));
  await page.goto("/#session=A");
  await page.context().grantPermissions(["clipboard-read", "clipboard-write"], {
    origin: new URL(page.url()).origin,
  });

  const actions = page.locator('[data-testid="message-actions"][data-message-id="assistant-actions-synthetic"]');
  await expect(actions).toBeVisible();
  await page.locator('[data-testid="message-item"][data-message-id="assistant-actions-synthetic"]').hover();
  await actions.getByRole("button", { name: "复制" }).click();
  await expect(actions.getByRole("button", { name: "已复制" })).toBeVisible();
  await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toBe(
    "Synthetic assistant copy payload",
  );

  const like = actions.getByRole("button", { name: "赞" });
  const dislike = actions.getByRole("button", { name: "踩" });
  await like.click();
  await expect(like).toHaveAttribute("aria-pressed", "true");
  await dislike.click();
  await expect(like).toHaveAttribute("aria-pressed", "false");
  await expect(dislike).toHaveAttribute("aria-pressed", "true");
  await dislike.click();
  await expect(dislike).toHaveAttribute("aria-pressed", "false");
  await expect(like).toHaveAttribute("aria-pressed", "true");
});

test("assistant message fork requests the selected reply and enters the returned session", async ({ page }) => {
  await configureFixture(page, () => {
    window.__fixture.setPage("A", {
      messages: [{
        msgId: "assistant-fork-synthetic",
        role: "assistant",
        msgContent: "Synthetic fork source answer",
        actions: { fork: true },
        timestamp: 1_700_000_000_004,
      }],
      hasMore: false,
    });
    window.__fixture.setPage("synthetic-forked-session", {
      messages: [{
        msgId: "forked-assistant-restored",
        role: "assistant",
        msgContent: "Synthetic restored fork transcript",
        timestamp: 1_700_000_000_005,
      }],
      hasMore: false,
    });
    window.__fixture.setResponse("getSessionForkOptions", {
      canFork: true,
      suggestedTitle: "Synthetic fork title",
      nextForkOrdinal: 1,
      sourceTitle: "Synthetic source",
      worktreeVisible: false,
      worktreeEligible: false,
    });
    window.__fixture.setResponse("forkSession", {
      session: {
        sessionId: "synthetic-forked-session",
        agentName: "synthetic-A",
        title: "Synthetic fork title",
        workspaceDir: "/synthetic/workspace",
      },
    });
  });
  await page.goto("/#session=A");

  const actions = page.locator('[data-testid="message-actions"][data-message-id="assistant-fork-synthetic"]');
  await page.locator('[data-testid="message-item"][data-message-id="assistant-fork-synthetic"]').hover();
  await actions.getByRole("button", { name: "复制为新会话" }).click();
  const dialog = page.getByTestId("fork-dialog");
  await expect(dialog).toBeVisible();
  await expect(dialog.getByLabel("会话名称")).toHaveValue("Synthetic fork title");
  await page.evaluate(() => {
    window.__forkDialogExitEnded = false;
    document.addEventListener("animationend", (event) => {
      if (
        event.target instanceof HTMLElement &&
        event.target.classList.contains("webui-dialog-mask") &&
        event.animationName === "webui-motion-surface-exit"
      ) {
        window.__forkDialogExitEnded = true;
      }
    }, { capture: true });
  });
  await dialog.getByRole("button", { name: "取消" }).click();
  await expect.poll(() => page.evaluate(() => window.__forkDialogExitEnded)).toBe(true);
  await expect(dialog).toHaveCount(0);
  await page.locator('[data-testid="message-item"][data-message-id="assistant-fork-synthetic"]').hover();
  await actions.getByRole("button", { name: "复制为新会话" }).click();
  await expect(dialog).toBeVisible();
  await dialog.getByLabel("会话名称").fill("Forked from selected answer");
  await dialog.getByRole("button", { name: "复制并进入" }).click();

  await expect.poll(() => page.evaluate(() => window.__fixture.requests.filter((request) => request.operation === "forkSession"))).toHaveLength(1);
  const request = await page.evaluate(() => window.__fixture.requests.find((item) => item.operation === "forkSession"));
  const reply = await page.evaluate(() => window.__fixture.replies.find((item) => item.operation === "forkSession"));
  expect(reply.body.session.sessionId).toBe("synthetic-forked-session");
  expect(request.body).toMatchObject({
    id: "A",
    assistantMessageId: "assistant-fork-synthetic",
    title: "Forked from selected answer",
    useSuggestedTitle: false,
    createIsolatedWorktree: false,
  });
  await expect(page).toHaveURL(/#session=synthetic-forked-session/);
  const forkedTranscript = page.locator('[data-webui-transcript="synthetic-forked-session"]');
  await expect(forkedTranscript).toBeVisible();
  await expect(forkedTranscript.getByText("Synthetic restored fork transcript")).toBeVisible();
});

test("A history is never rendered during B's delayed first page", async ({ page }) => {
  // A session switch fans out into three concurrent `getMessages` for B
  // (transcript first page, context usage, workspace history progress).
  // `delayNext` would only hold whichever goes out first — which is the
  // composer's context-usage call, not the transcript's — so the transcript
  // page would land anyway and the assertion below would prove nothing.
  await configureFixture(page, () => window.__fixture.delayEvery("getMessages", { id: "B" }));
  await page.goto("/#session=A");
  await expect(page.getByText("History A synthetic")).toBeVisible();

  await switchSession(page, "B");
  await expect.poll(() => page.evaluate(() => window.__fixture.pending.some((item) => item.operation === "getMessages" && item.body.id === "B"))).toBe(true);
  const skeleton = page.locator(".webui-skeleton.webui-motion-loading").first();
  await expect(skeleton).toBeVisible();
  await expect.poll(() => skeleton.evaluate((element) => getComputedStyle(element).animationName)).toBe("webui-skeleton-pulse");
  const skeletonColumnLeft = await page.locator('[data-testid="chat-skeleton"] > .webui-stack').evaluate((element) => element.getBoundingClientRect().left);
  const messageListLeft = await page.locator('[data-webui-message-list="true"]').evaluate((element) => element.getBoundingClientRect().left);
  expect(Math.abs(skeletonColumnLeft - messageListLeft)).toBeLessThanOrEqual(1);
  const skeletonLines = await page.locator('[data-testid="chat-skeleton"] .webui-skeleton-group').first().locator(":scope > .webui-skeleton").evaluateAll((elements) => elements.map((element) => {
    const rect = element.getBoundingClientRect();
    return { top: rect.top, bottom: rect.bottom, width: rect.width };
  }));
  expect(skeletonLines).toHaveLength(8);
  expect(skeletonLines.slice(1).every((line, index) => line.top - skeletonLines[index].bottom >= 8)).toBe(true);
  expect(new Set(skeletonLines.map((line) => line.width)).size).toBeGreaterThan(4);
  expect(skeletonLines.slice(1).some((line, index) => line.width > skeletonLines[index].width)).toBe(true);
  await expect(page.getByText("History A synthetic")).toHaveCount(0);
  await expect(page.getByText("History B synthetic")).toHaveCount(0);

  const released = await page.evaluate(() => window.__fixture.resolveAllPending("getMessages", { id: "B" }, { messages: [{ msgId: "history-B", role: "user", msgContent: "History B synthetic", timestamp: 1_700_000_000_002 }], hasMore: false }));
  expect(released).toBeGreaterThan(0);
  await expect(page.getByText("History B synthetic")).toBeVisible();
  await expect(page.getByText("History A synthetic")).toHaveCount(0);
});

test("late A loadOlder completion leaves B messages, loading, and errors untouched", async ({ page }) => {
  await configureFixture(page, () => {
    window.__fixture.setPage("A", { messages: [{ msgId: "history-A", role: "user", msgContent: "History A synthetic", timestamp: 1_700_000_000_001 }], hasMore: true, nextCursor: "cursor-A" });
    window.__fixture.setPage("B", { messages: [{ msgId: "history-B", role: "user", msgContent: "History B synthetic", timestamp: 1_700_000_000_002 }], hasMore: true, nextCursor: "cursor-B" });
    window.__fixture.delayNext("getMessages", { id: "A", before: "cursor-A" });
  });
  await page.goto("/#session=A");
  await expect(page.getByText("History A synthetic")).toBeVisible();
  await page.getByRole("button", { name: "加载更早消息" }).click();
  await expect.poll(() => page.evaluate(() => window.__fixture.pending.some((item) => item.operation === "getMessages" && item.body.before === "cursor-A"))).toBe(true);

  await switchSession(page, "B");
  await expect(page.getByText("History B synthetic")).toBeVisible();
  const bViewport = page.locator('[data-webui-session-scroll="true"]');
  await bViewport.evaluate((element) => { element.scrollTop = 700; });
  const bScrollTop = await bViewport.evaluate((element) => element.scrollTop);
  await page.evaluate(() => window.__fixture.resolve("getMessages", { id: "A", before: "cursor-A" }, { messages: [{ msgId: "late-A-page", role: "user", msgContent: "Late A page synthetic", timestamp: 1_699_999_999_999 }], hasMore: false }));

  await expect(page.getByText("History B synthetic")).toBeVisible();
  await expect.poll(() => bViewport.evaluate((element) => element.scrollTop)).toBe(bScrollTop);
  await expect(page.getByText("Late A page synthetic")).toHaveCount(0);
  await expect(page.getByRole("alert")).toHaveCount(0);
  await expect(page.getByRole("button", { name: "正在加载更早消息" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "加载更早消息" })).toBeEnabled();
});

test("watchEvents keeps a spawned subagent through its next status event", async ({ page }) => {
  await openApp(page, "#session=A");
  await expect(page.getByTestId("progress-overview-panel")).toBeVisible();
  await page.evaluate(() => window.__fixture.emitEvent({ type: "session.spawned", payload: { sessionId: "A", generic: { eventType: "session.spawned", data: { sessionId: "child-A1", agentName: "synthetic-child", parentSessionId: "A", status: "running", title: "Synthetic child" } } }, timestamp: 1_700_000_000_100, source: "synthetic" }));
  await expect(page.getByText("Synthetic child")).toBeVisible();
  await page.evaluate(() => window.__fixture.emitEvent({ type: "session.status_updated", payload: { sessionId: "A", generic: { eventType: "session.status_updated", data: { sessionId: "child-A1", status: "running", title: "Synthetic child" } } }, timestamp: 1_700_000_000_101, source: "synthetic" }));
  await expect(page.getByText("Synthetic child")).toBeVisible();
});

test("stream DONE settles A after switching to B and A frames stay out of B", async ({ page }) => {
  await openApp(page, "#session=A");
  const composer = page.getByPlaceholder("输入消息…（输入 / 唤起命令）");
  await composer.fill("Synthetic turn A");
  await page.getByRole("button", { name: "发送" }).click();
  await expect(page.getByText("思考中…")).toBeVisible();
  await expect.poll(() => page.evaluate(() => window.__fixture.requests.some((request) => request.operation === "sendMessage" && request.body.id === "A"))).toBe(true);

  await switchSession(page, "B");
  await expect(page.getByText("History B synthetic")).toBeVisible();
  const bHistoryCount = await page.getByText("History B synthetic").count();
  await page.evaluate(() => window.__fixture.emitStream("A", { dataJson: JSON.stringify({ type: "agent_message", agent_message: { msg_id: "late-live-A", msg_content: "Late live A synthetic" } }) }));
  await expect(page.getByText("Late live A synthetic")).toHaveCount(0);
  await page.evaluate(() => window.__fixture.emitStream("A", { dataJson: "[DONE]" }));
  await page.evaluate(() => window.__fixture.emitStream("A", { dataJson: JSON.stringify({ type: "agent_message", agent_message: { msg_id: "post-done-live-A", msg_content: "Post DONE A synthetic" } }) }));
  await expect(page.getByText("Post DONE A synthetic")).toHaveCount(0);
  await expect(page.getByText("History B synthetic")).toHaveCount(bHistoryCount);

  await switchSession(page, "A");
  await expect(page.getByText("思考中…")).toHaveCount(0);
});

test("home turn migrates its live writer once to the newly created session", async ({ page }) => {
  await openApp(page, "");
  const composer = page.getByPlaceholder("输入消息…（输入 / 唤起命令）");
  await composer.fill("Synthetic home turn");
  await page.getByRole("button", { name: "发送" }).click();
  await expect.poll(() => page.evaluate(() => window.__fixture.requests.some((request) => request.operation === "createSession"))).toBe(true);
  await expect.poll(() => page.evaluate(() => window.__fixture.requests.some((request) => request.operation === "sendMessage" && request.body.id === "created-C"))).toBe(true);
  await expect.poll(() => page.evaluate(() => window.__fixture.activeStreamSessionIds())).toContain("created-C");
  await expect.poll(() => page.evaluate(() => window.__fixture.activeStreamSessionIds())).not.toContain("__webui-home__");
  await expect.poll(() => page.evaluate(() => new URLSearchParams(location.hash.replace(/^#/u, "")).get("session"))).toBe("created-C");
  await expect(page.getByText("思考中…")).toBeVisible();
  const createdTranscript = page.locator('[data-webui-transcript="created-C"]');
  await expect(createdTranscript).toBeVisible();
  await page.evaluate(() => window.__fixture.emitStream("created-C", { dataJson: JSON.stringify({ type: "agent_message", agent_message: { msg_id: "created-live-C", msg_content: "Transferred stream C synthetic" } }) }));
  await expect(createdTranscript.getByText("Transferred stream C synthetic")).toBeVisible();
  await page.evaluate(() => { window.location.hash = ""; });
  await expect(page.getByPlaceholder("输入消息…（输入 / 唤起命令）")).toBeVisible();
  await expect(page.getByText("Transferred stream C synthetic")).toHaveCount(0);
  await expect(page.getByText("思考中…")).toHaveCount(0);
  await switchSession(page, "created-C");
  await expect(createdTranscript.getByText("Transferred stream C synthetic")).toBeVisible();
  await page.evaluate(() => window.__fixture.emitStream("created-C", { dataJson: "[DONE]" }));
  await expect(page.getByText("思考中…")).toHaveCount(0);
  await expect.poll(() => page.evaluate(() => new URLSearchParams(location.hash.replace(/^#/u, "")).get("session"))).toBe("created-C");
  await expect.poll(() => page.evaluate(() => window.__fixture.requests.filter((request) => request.operation === "createSession").length)).toBe(1);
  await expect.poll(() => page.evaluate(() => window.__fixture.requests.filter((request) => request.operation === "sendMessage" && request.body.id === "created-C").length)).toBe(1);
});

test("New Task fences a pending home creation without stealing the new draft or navigation", async ({ page }) => {
  await configureFixture(page, () => {
    window.__fixture.setModels([{
      providerId: "fixture-provider",
      providerName: "Fixture Provider",
      modelId: "fixture-model",
      displayName: "Fixture Model",
    }]);
    window.__fixture.delayNext("createSession", { name: "main" });
  });
  await openApp(page, "");
  await page.locator(".webui-brand-create-button").click();
  await expect.poll(() => page.evaluate(() => location.hash)).toBe("");
  const input = page.getByPlaceholder("输入消息…（输入 / 唤起命令）");
  await input.fill("Pending home submission");
  await expect(page.getByRole("button", { name: "发送" })).toBeEnabled();
  await page.getByRole("button", { name: "发送" }).click();
  await expect.poll(() => page.evaluate(() => window.__fixture.pending.some(
    (request) => request.operation === "createSession" && request.body.name === "main",
  ))).toBe(true);

  await page.locator(".webui-brand-create-button").click();
  await expect.poll(() => page.evaluate(() => location.hash)).toBe("");
  await input.fill("Draft for the replacement home");

  await page.evaluate(() => window.__fixture.resolve("createSession", { name: "main" }, { sessionId: "late-created" }));
  await expect.poll(() => page.evaluate(() => window.__fixture.requests.some(
    (request) => request.operation === "sendMessage" && request.body.id === "late-created",
  ))).toBe(true);
  await expect.poll(() => page.evaluate(() => location.hash)).toBe("");
  await expect(input).toHaveValue("Draft for the replacement home");
});

test("a late questionnaire.dismiss cannot revive the turn after a local skip", async ({ page }) => {
  await openApp(page, "#session=A");
  const composer = page.getByPlaceholder("输入消息…（输入 / 唤起命令）");
  await composer.fill("Synthetic plan turn");
  await page.getByRole("button", { name: "发送" }).click();
  // Anchors the assertion below: the live indicator is genuinely on in this
  // state, so its disappearance is a real observation rather than a phase
  // that was never entered.
  await expect(page.getByText("思考中…")).toBeVisible();

  const requestId = "synthetic-questionnaire-1";
  await page.evaluate((id) => window.__fixture.emitEvent({
    type: "questionnaire.ask",
    payload: {
      sessionId: "A",
      request: {
        schemaVersion: 2,
        id,
        title: "Synthetic questionnaire",
        presentation: { replaceComposer: true, showProgress: false, allowBackNavigation: false },
        steps: [{
          id: "step-1",
          question: "Proceed with the synthetic plan?",
          selectionMode: 1,
          allowOther: false,
          otherPlaceholder: "",
          required: true,
          options: [{ id: "yes", label: "Yes" }],
        }],
      },
    },
    timestamp: 1_700_000_000_200,
    source: "synthetic",
  }), requestId);
  await expect(page.getByTestId("questionnaire-composer")).toBeVisible();

  await page.getByRole("button", { name: "跳过" }).click();
  await expect(page.getByTestId("questionnaire-composer")).toHaveCount(0);
  await expect(page.getByText("思考中…")).toHaveCount(0);

  // The runtime's late echo of the same resolution. A skip is reported as
  // `answered`, so this payload gives the client no way to tell it apart from
  // a normal answer — only "is it still the request I am showing?" does.
  await page.evaluate((id) => window.__fixture.emitEvent({
    type: "questionnaire.dismiss",
    payload: { sessionId: "A", requestId: id, status: "answered" },
    timestamp: 1_700_000_000_201,
    source: "synthetic",
  }), requestId);

  await expect(page.getByTestId("questionnaire-composer")).toHaveCount(0);
  await expect(page.getByText("思考中…")).toHaveCount(0);
});

test("a session switch reads the page once per need, not once per reader", async ({ page }) => {
  // The composer used to load the page itself, only to read `contextSnapshot`
  // from it: with the transcript's own read and the workspace history progress
  // read, a switch cost three `getMessages` for one session. Context inspection
  // now joins the transcript history owner's keyed read (plan §4.5).
  //
  // The count is settled before it is asserted: a poll for "at most two" is
  // satisfied by zero reads, which is how an earlier version of this case passed
  // with the composer's read still in place. What this case holds is the settled
  // count — a switch reads the page twice, and a third reader would fail it. That
  // the composer's own read is gone is proven at the unit seam instead
  // (`transcript-fences.test.ts`: the inspection answers from the cached page and
  // reads nothing), because in this fixture the composer's read never fires.
  await configureFixture(page, () => undefined);
  await openApp(page);

  await switchSession(page, "B");
  await expect(page.getByText("History B synthetic")).toBeVisible();

  const reads = () =>
    page.evaluate(() =>
      window.__fixture.requests.filter(
        (request) => request.operation === "getMessages" && request.body?.id === "B",
      ).length,
    );
  // ONE read for the page, shared by every reader that needs it: the transcript,
  // the composer's context inspection and the workspace history progress all
  // reach it through the history owner's keyed resource. The join is why the count
  // did not grow when the context read started going through the owner, and a
  // reader that stopped joining (or a new one that issues its own request) makes
  // this 2.
  await expect.poll(reads).toBe(1);
  // Settled: nothing else may read the same page afterwards.
  await page.waitForTimeout(400);
  expect(await reads()).toBe(1);
});

/* Mermaid fences in the transcript, against the real library.
 *
 * The unit suite mocks `mermaid` (the Node environment has no DOM for it), so
 * this is where the library actually runs: the diagram renders to SVG, the
 * chunk loads on demand, and the failure path falls back to the plain fence.
 * The theme case matters because Mermaid bakes its palette into the SVG — a
 * diagram drawn with the light palette is a light diagram even on a dark
 * page, so the renderer has to follow the app's theme. */
const MERMAID_DIAGRAM = "graph TD;\n  A[开始] --> B[结束];";

async function stageTranscript(page, messages) {
  // `addInitScript` with an argument, not `configureFixture`: the fixture
  // setup is serialized with `toString()`, so it cannot close over the
  // messages.
  await page.addInitScript((value) => {
    window.__WEBUI_FIXTURE_SETUP__ ??= [];
    window.__WEBUI_FIXTURE_SETUP__.push(() => window.__fixture.setPage("A", { messages: value, hasMore: false }));
  }, messages);
}

test("a mermaid fence renders as a diagram, not as text", async ({ page }) => {
  await stageTranscript(page, [
    { msgId: "m-1", role: "assistant", msgContent: "```mermaid\n" + MERMAID_DIAGRAM + "\n```", timestamp: 1_700_000_000_001 },
  ]);
  await openApp(page, "#session=A");

  // The real library, in a real browser: the fence becomes an SVG.
  const diagram = page.locator(".webui-mermaid svg");
  await expect(diagram).toBeVisible({ timeout: 20_000 });
  // …and the diagram is the fence's own content, not the source text.
  await expect(page.locator(".webui-mermaid pre")).toHaveCount(0);
  await expect(diagram.locator("text").first()).toContainText("开始");
});

test("an invalid diagram falls back to the plain fence", async ({ page }) => {
  await stageTranscript(page, [
    { msgId: "m-2", role: "assistant", msgContent: "```mermaid\nthis is not a diagram at all {{{\n```", timestamp: 1_700_000_000_001 },
  ]);
  await openApp(page, "#session=A");

  // The failure path: no SVG, and the original text back in a plain fence —
  // the markup the fence had before Mermaid existed.
  await expect(page.locator(".webui-mermaid svg")).toHaveCount(0);
  const fallback = page.locator(".webui-code-block code");
  await expect(fallback).toBeVisible();
  await expect(fallback).toContainText("this is not a diagram at all");
});

test("a diagram follows the app's theme", async ({ page }) => {
  await stageTranscript(page, [
    { msgId: "m-3", role: "assistant", msgContent: "```mermaid\n" + MERMAID_DIAGRAM + "\n```", timestamp: 1_700_000_000_001 },
  ]);
  await openApp(page, "#session=A");
  await expect(page.locator(".webui-mermaid svg")).toBeVisible({ timeout: 20_000 });

  // Mermaid bakes its palette into the SVG it returns, so a diagram drawn
  // with the light palette is a light diagram even on a dark page. The
  // comparison is between two runs rather than against a literal colour, so
  // it survives a palette change in the library.
  const readPalette = () =>
    page.locator(".webui-mermaid svg").evaluate((node) => node.querySelector("style")?.textContent ?? "");
  const lightPalette = await readPalette();

  // The app's own preference — not a hand-set class: the app applies the
  // stored theme to `<html>` at boot, and the renderer reads that class when
  // it draws.
  await page.addInitScript(() => {
    window.localStorage.setItem("webui-theme", "dark");
  });
  await page.reload();
  await expect(page.locator(".webui-mermaid svg")).toBeVisible({ timeout: 20_000 });
  await expect(page.locator("html")).toHaveClass(/dark/);

  expect(await readPalette()).not.toBe(lightPalette);
});

test("a drawn diagram repaints when the theme switches, without a reload", async ({ page }) => {
  await stageTranscript(page, [
    { msgId: "m-6", role: "assistant", msgContent: "```mermaid\n" + MERMAID_DIAGRAM + "\n```", timestamp: 1_700_000_000_001 },
  ]);
  await openApp(page, "#session=A");
  await expect(page.locator(".webui-mermaid svg")).toBeVisible({ timeout: 20_000 });
  const readPalette = () =>
    page.locator(".webui-mermaid svg").evaluate((node) => node.querySelector("style")?.textContent ?? "");
  const lightPalette = await readPalette();

  // No reload happens anywhere below this marker — a reload would wipe it, so
  // reading it back at the end is the proof that the repaint came from the
  // renderer hearing the theme change, not from the page coming back.
  await page.evaluate(() => {
    window.__webuiNoReloadWitness = true;
  });

  // The app's own control, driven the way a user drives it (the same flow
  // `settings-theme.spec.mjs` uses): user menu, 设置, 深色模式. That click
  // flips the `dark` class on `<html>`, and the diagram must redraw — the
  // palette is baked into the SVG, so a theme switch that does not redraw
  // leaves a light diagram sitting on a dark page until the next navigation.
  // This is the path the reload-based case above cannot see.
  await page.locator('[data-testid="sidebar-user-menu-trigger"]').click();
  await page.locator('[data-testid="user-menu-settings"]').click();
  await expect(page.locator('[role="dialog"][aria-label="设置"]')).toBeVisible();
  await page.locator('[data-testid="mavis-settings-appearance-row"] .mavis-settings-theme-option', { hasText: "深色模式" }).click();
  await expect(page.locator("html")).toHaveClass(/dark/);

  await expect
    .poll(async () => readPalette(), { timeout: 20_000 })
    .not.toBe(lightPalette);
  expect(await page.evaluate(() => window.__webuiNoReloadWitness)).toBe(true);
  // The repaint produced a rendered diagram again — not a fallback.
  await expect(page.locator(".webui-mermaid svg")).toBeVisible();
  await expect(page.locator(".webui-code-block")).toHaveCount(0);
});

test("a wide diagram fits its container", async ({ page }) => {
  // A wide diagram must not push the transcript sideways: the SVG scales with
  // the container (`max-width: 100%`, `height: auto`).
  await stageTranscript(page, [
    {
      msgId: "m-4",
      role: "assistant",
      msgContent: "```mermaid\ngraph LR;\n" + Array.from({ length: 12 }, (_, index) => `  N${index}[节点${index}]`).join("\n") + ";\n```",
      timestamp: 1_700_000_000_001,
    },
  ]);
  await openApp(page, "#session=A");
  const diagram = page.locator(".webui-mermaid svg");
  await expect(diagram).toBeVisible({ timeout: 20_000 });
  const sizes = await diagram.evaluate((node) => ({
    svg: node.getBoundingClientRect().width,
    container: node.parentElement?.getBoundingClientRect().width ?? 0,
  }));
  expect(sizes.svg).toBeLessThanOrEqual(sizes.container + 1);
});

test("a half-streamed fence falls back instead of breaking the transcript", async ({ page }) => {
  // A fence that has not finished arriving (the model is still streaming) is
  // an incomplete code block: the diagram cannot render, and the fence must
  // fall back to the plain source rather than leave the transcript broken.
  await stageTranscript(page, [
    { msgId: "m-5", role: "assistant", msgContent: "```mermaid\ngraph TD;\n  A[开始] --> B[结", timestamp: 1_700_000_000_001 },
  ]);
  await openApp(page, "#session=A");

  await expect(page.locator(".webui-mermaid svg")).toHaveCount(0);
  await expect(page.locator(".webui-code-block code")).toBeVisible();
  // The transcript is still alive: the rest of the message is on screen.
  await expect(page.getByPlaceholder("输入消息…（输入 / 唤起命令）")).toBeVisible();
});

test("message actions unlock on hover and keyboard focus and keep buttons whole when narrow", async ({ page }) => {
  await configureFixture(page, () => window.__fixture.setPage("A", {
    messages: [{
      msgId: "user-actions-visibility",
      role: "user",
      msgContent: "Synthetic user action visibility payload",
      actions: { rewind: true, edit: true },
      timestamp: 1_700_000_000_003,
    }],
    hasMore: false,
  }));
  await page.goto("/#session=A");
  await page.context().grantPermissions(["clipboard-read", "clipboard-write"], {
    origin: new URL(page.url()).origin,
  });
  const message = page.locator('[data-testid="message-item"][data-message-id="user-actions-visibility"]');
  const actions = message.locator('[data-testid="user-message-actions"]');
  const copy = actions.getByTestId("user-message-copy-button");

  // A precise-hover device starts hidden and cannot receive a stray click.
  await expect.poll(() => actions.evaluate((element) => ({
    opacity: getComputedStyle(element).opacity,
    pointerEvents: getComputedStyle(element).pointerEvents,
  }))).toEqual({ opacity: "0", pointerEvents: "none" });

  await message.hover();
  await expect.poll(() => actions.evaluate((element) => ({
    opacity: getComputedStyle(element).opacity,
    pointerEvents: getComputedStyle(element).pointerEvents,
  }))).toEqual({ opacity: "1", pointerEvents: "auto" });
  await copy.click();
  await expect(copy).toHaveAttribute("aria-label", "已复制");

  // Leaving with focus released hides the row again; keyboard focus reveals it
  // without a pointer.
  await page.evaluate(() => {
    if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
  });
  await page.mouse.move(0, 0);
  await expect.poll(() => actions.evaluate((element) => getComputedStyle(element).opacity)).toBe("0");
  let focusedTestId = "";
  for (let index = 0; index < 200; index += 1) {
    await page.keyboard.press("Tab");
    focusedTestId = await page.evaluate(() => document.activeElement?.getAttribute("data-testid") ?? "");
    if (focusedTestId === "user-message-copy-button") break;
  }
  expect(focusedTestId).toBe("user-message-copy-button");
  await expect.poll(() => actions.evaluate((element) => ({
    opacity: getComputedStyle(element).opacity,
    pointerEvents: getComputedStyle(element).pointerEvents,
  }))).toEqual({ opacity: "1", pointerEvents: "auto" });
  await page.keyboard.press("Enter");
  await expect(copy).toHaveAttribute("aria-label", "已复制");

  // A narrow column wraps the timestamp instead of shrinking the buttons.
  await page.setViewportSize({ width: 240, height: 720 });
  await message.hover();
  await expect.poll(() => actions.evaluate((element) => getComputedStyle(element).opacity)).toBe("1");
  const geometry = await message.evaluate((element) => {
    const row = element.querySelector('[data-testid="user-message-actions"]');
    const timestamp = row?.querySelector(".webui-message-timestamp");
    const buttons = [...(row?.querySelectorAll("button") ?? [])];
    const rect = (node) => {
      const box = node.getBoundingClientRect();
      return { left: box.left, right: box.right, top: box.top, bottom: box.bottom, width: box.width };
    };
    return {
      message: rect(element),
      timestamp: timestamp ? rect(timestamp) : undefined,
      buttons: buttons.map(rect),
    };
  });
  expect(geometry.timestamp).toBeDefined();
  expect(geometry.buttons.length).toBeGreaterThan(0);
  for (const button of geometry.buttons) {
    expect(button.width).toBeGreaterThanOrEqual(24);
    expect(button.right).toBeLessThanOrEqual(geometry.message.right + 1);
    const time = geometry.timestamp;
    const overlaps =
      button.left < time.right &&
      button.right > time.left &&
      button.top < time.bottom - 1 &&
      button.bottom > time.top + 1;
    expect(overlaps).toBe(false);
  }
  await message.screenshot({ path: test.info().outputPath("message-actions-narrow.png") });
});

test("message actions stay discoverable and usable on a touch device", async ({ page, browser }) => {
  await configureFixture(page, () => window.__fixture.setPage("A", {
    messages: [{
      msgId: "assistant-actions-touch-default",
      role: "assistant",
      msgContent: "Default context placeholder",
      timestamp: 1_700_000_000_003,
    }],
    hasMore: false,
  }));
  await openApp(page, "#session=A");
  const origin = test.info().config.metadata.webuiBrowserOrigin;
  const context = await browser.newContext({
    baseURL: origin,
    viewport: { width: 390, height: 844 },
    hasTouch: true,
    isMobile: true,
    deviceScaleFactor: 1,
    locale: "zh-CN",
    timezoneId: "Asia/Shanghai",
    colorScheme: "light",
    reducedMotion: "reduce",
  });
  const touchPage = await context.newPage();
  try {
    await configureFixture(touchPage, () => window.__fixture.setPage("A", {
      messages: [{
        msgId: "assistant-actions-touch",
        role: "assistant",
        msgContent: "Synthetic assistant touch action payload",
        timestamp: 1_700_000_000_003,
      }],
      hasMore: false,
    }));
    await openApp(touchPage, "#session=A");
    const message = touchPage.locator('[data-testid="message-item"][data-message-id="assistant-actions-touch"]');
    const actions = message.locator('[data-testid="message-actions"]');
    await expect(actions).toBeVisible();
    await expect.poll(() => actions.evaluate((element) => ({
      opacity: getComputedStyle(element).opacity,
      pointerEvents: getComputedStyle(element).pointerEvents,
    }))).toEqual({ opacity: "1", pointerEvents: "auto" });
    const like = actions.getByRole("button", { name: "赞" });
    await like.tap();
    await expect(like).toHaveAttribute("aria-pressed", "true");
    await message.screenshot({ path: test.info().outputPath("message-actions-touch.png") });
  } finally {
    await context.close();
  }
});

test("a narrow conversation renders a long Mini App suggestion card and creation feedback", async ({ page }) => {
  const title = "每日错题整理助手：按题型汇总并保留原始截图与复习记录";
  const reason = "你提到每次练习后都手工整理错题，希望自动归类并追踪长期薄弱点 /workspace/very/long/path/without/spaces";
  const accepted = "用户认可按题型统计并保留每次练习的原始记录与错因";
  const rules = "固定规则保留错题来源、统计口径和可追溯明细，不因界面宽度改变";
  const inputs = "每日错题、原始截图路径与补充说明";
  const outputs = "按题型汇总的长期统计视图与可追溯明细";
  await page.setViewportSize({ width: 360, height: 780 });
  await configureFixture(page, () => {
    window.__fixture.setPage("A", {
      messages: [{
        msgId: "miniapp-suggestion-narrow",
        role: "assistant",
        msgContent: "可以做成一个应用。\n<genui-miniapp-suggestion title=\"每日错题整理助手：按题型汇总并保留原始截图与复习记录\" reason=\"你提到每次练习后都手工整理错题，希望自动归类并追踪长期薄弱点 /workspace/very/long/path/without/spaces\" accepted=\"用户认可按题型统计并保留每次练习的原始记录与错因\" rules=\"固定规则保留错题来源、统计口径和可追溯明细，不因界面宽度改变\" inputs=\"每日错题、原始截图路径与补充说明\" outputs=\"按题型汇总的长期统计视图与可追溯明细\"/>",
        timestamp: 1_700_000_000_020,
      }],
      hasMore: false,
    });
    window.__fixture.setResponse("reviewMiniAppSuggestion", { admitted: true });
    window.__fixture.setResponse("dismissMiniAppSuggestion", { success: true });
    window.__fixture.delayEvery("startMiniAppCreation", {});
  });
  await openApp(page, "#session=A");
  const card = page.getByTestId("miniapp-suggestion-card");
  await expect(card).toBeVisible();
  for (const value of [title, reason, accepted, rules, inputs, outputs]) {
    await expect(card).toContainText(value);
  }
  const geometry = await card.evaluate((element) => {
    const details = [...element.querySelectorAll('[data-testid="miniapp-suggestion-details"] > div')];
    const buttons = [...element.querySelectorAll("button")];
    const box = element.getBoundingClientRect();
    return {
      left: box.left,
      right: box.right,
      scrollWidth: element.scrollWidth,
      clientWidth: element.clientWidth,
      viewportWidth: window.innerWidth,
      detailColumns: details.map((node) => node.getBoundingClientRect().left),
      detailTops: details.map((node) => node.getBoundingClientRect().top),
      buttonRights: buttons.map((node) => node.getBoundingClientRect().right),
    };
  });
  expect(geometry.left).toBeGreaterThanOrEqual(0);
  expect(geometry.right).toBeLessThanOrEqual(geometry.viewportWidth + 1);
  expect(geometry.scrollWidth).toBeLessThanOrEqual(geometry.clientWidth + 1);
  expect(new Set(geometry.detailColumns).size).toBe(1);
  expect(geometry.detailTops[1]).toBeGreaterThan(geometry.detailTops[0]);
  for (const right of geometry.buttonRights) expect(right).toBeLessThanOrEqual(geometry.right + 1);

  const create = card.getByTestId("miniapp-suggestion-create");
  const dismiss = card.getByTestId("miniapp-suggestion-dismiss");
  await create.click();
  await expect(create).toBeDisabled();
  await expect(create).toContainText("正在创建…");
  await expect(dismiss).toBeDisabled();
  await page.evaluate(() => window.__fixture.resolve("startMiniAppCreation", {}, {
    id: "creation-suggested",
    pluginId: "created.suggested",
    requirements: "每日错题整理助手：按题型汇总并保留原始截图与复习记录",
    status: "building",
    createdAt: 1_700_000_000_021,
  }));
  const created = card.getByTestId("miniapp-suggestion-created");
  await expect(created).toBeVisible();
  await expect(created).toContainText("已开始创建");
  await expect(create).toHaveCount(0);
  await card.screenshot({ path: test.info().outputPath("miniapp-suggestion-narrow-created.png") });

  await page.evaluate(() => localStorage.setItem("webui-theme", "dark"));
  await page.reload();
  const darkCard = page.getByTestId("miniapp-suggestion-card");
  await expect(darkCard).toBeVisible();
  const darkOverflow = await darkCard.evaluate((element) => element.scrollWidth <= element.clientWidth + 1);
  expect(darkOverflow).toBe(true);
  await darkCard.screenshot({ path: test.info().outputPath("miniapp-suggestion-narrow-dark.png") });
});

test("streaming text fades only newly appended content and settles visibly when complete", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await openApp(page);
  await startTurn(page, "A", "Stream a progressively visible answer");

  const result = await page.evaluate(async () => {
    const frame = (body) =>
      window.__fixture.emitStream("A", {
        dataJson: typeof body === "string" ? body : JSON.stringify(body),
      });
    const bodyOf = () => document.querySelector('[data-webui-assistant-body="fade-live"]');
    const waitFor = (check, label) =>
      new Promise((resolve, reject) => {
        const started = performance.now();
        const tick = () => {
          if (check()) return resolve();
          if (performance.now() - started > 8000) return reject(new Error(`timed out: ${label}`));
          requestAnimationFrame(tick);
        };
        requestAnimationFrame(tick);
      });
    const spans = () => [...(bodyOf()?.querySelectorAll('[data-webui-reply-reveal]') ?? [])];
    const minOpacity = () => {
      const active = spans();
      return active.length === 0
        ? 1
        : Math.min(...active.map((span) => Number(getComputedStyle(span).opacity)));
    };

    frame({
      type: "agent_message",
      agent_message: { msg_id: "msg-user-fade", msg_content: "Stream a progressively visible answer" },
    });
    frame({
      type: "agent_message_chunk",
      agent_message_chunk: { msg_id: "fade-live", msg_content: "旧文字稳定。" },
    });
    await waitFor(() => bodyOf()?.textContent?.includes("旧文字稳定。"), "initial text");
    const initialFrames = [];
    const initialStart = performance.now();
    await new Promise((resolve) => {
      const sample = () => {
        initialFrames.push({
          time: performance.now() - initialStart,
          visibleGlyphs: spans().filter((el) => Number(getComputedStyle(el).opacity) > 0).length,
          opacity: minOpacity(),
          spans: spans().length,
        });
        if (performance.now() - initialStart < 260) requestAnimationFrame(sample);
        else resolve();
      };
      requestAnimationFrame(sample);
    });
    await waitFor(() => spans().length === 0, "initial fade to clean up");
    const oldText = bodyOf()?.textContent ?? "";
    const oldParagraph = bodyOf()?.querySelector(".webui-markdown p");

    const markdownStart = performance.now();
    frame({
      type: "agent_message_chunk",
      agent_message_chunk: {
        msg_id: "fade-live",
        msg_content: "\n\n**加粗** 与 `行内代码`。\n\n```js\nconst x = 1;\n```\n\n",
      },
    });
    const markdownFrames = [];
    await new Promise((resolve) => {
      const sample = () => {
        markdownFrames.push({
          time: performance.now() - markdownStart,
          opacity: minOpacity(),
          spans: spans().length,
          oldTextConnected: Boolean(oldParagraph?.isConnected),
          oldParagraphStable: oldParagraph === bodyOf()?.querySelector(".webui-markdown p"),
          oldTextOpacity:
            oldParagraph === null || oldParagraph === undefined
              ? null
              : Number(getComputedStyle(oldParagraph).opacity),
          oldTextSpans: oldParagraph?.querySelectorAll('[data-webui-reply-reveal]').length ?? 0,
        });
        if (performance.now() - markdownStart < 260) requestAnimationFrame(sample);
        else resolve();
      };
      requestAnimationFrame(sample);
    });
    await waitFor(() => spans().length === 0, "markdown fade to clean up");
    const markdown = {
      strong: bodyOf()?.querySelector("strong")?.textContent ?? "",
      code: bodyOf()?.querySelector("code")?.textContent ?? "",
      codeBlock: bodyOf()?.querySelector(".webui-code-block")?.textContent ?? "",
      spans: bodyOf()?.querySelectorAll('[data-webui-reply-reveal]').length ?? 0,
    };

    // Many small chunks must not leave one span per character behind.
    let maxActiveSpans = 0;
    for (let index = 0; index < 30; index += 1) {
      frame({
        type: "agent_message_chunk",
        agent_message_chunk: {
          msg_id: "fade-live",
          msg_content: `批量分片 ${index}：保持节点数量有界。\n\n`,
        },
      });
      maxActiveSpans = Math.max(maxActiveSpans, spans().length);
      await new Promise((resolve) => requestAnimationFrame(resolve));
    }
    await waitFor(
      () => (bodyOf()?.textContent ?? "").includes("批量分片 29：保持节点数量有界。"),
      "bulk chunks",
    );
    await waitFor(() => spans().length === 0, "bulk fade to clean up");
    const bulk = {
      spans: bodyOf()?.querySelectorAll('[data-webui-reply-reveal]').length ?? 0,
      paragraphs: bodyOf()?.querySelectorAll(".webui-markdown p").length ?? 0,
      text: bodyOf()?.textContent ?? "",
    };

    // After the preceding paragraphs freeze, sample the actual appended glyph,
    // not a marker elsewhere in the answer. Append again during its fade.
    const tailFrames = [];
    const append = (msg_content) => frame({
      type: "agent_message_chunk",
      agent_message_chunk: { msg_id: "fade-live", msg_content },
    });
    append("雾色");
    let appended = false;
    await waitFor(() => {
      const glyph = spans().find((span) => span.textContent.includes("雾"));
      if (!glyph) return appended;
      const style = getComputedStyle(glyph);
      const opacity = Number(style.opacity);
      tailFrames.push({
        opacity,
        shadow: style.textShadow,
        visible: glyph.getBoundingClientRect().width > 0 && style.visibility === "visible",
        continued: bodyOf().textContent.includes("雾色渐深"),
        prefixReplayed: spans().some((span) => !"雾色渐深".includes(span.textContent)),
      });
      if (!appended && opacity > 0) {
        append("渐深");
        appended = true;
      }
      return false;
    }, "tail reveal after a frozen prefix");
    await waitFor(() => spans().length === 0, "tail fade to clean up");

    // Completion inside the fade window must show the last words immediately.
    frame({
      type: "agent_message_chunk",
      agent_message_chunk: { msg_id: "fade-live", msg_content: "最终一段完整显示。" },
    });
    frame("[DONE]");
    const finalFrames = [];
    const finalStart = performance.now();
    await new Promise((resolve) => {
      const sample = () => {
        finalFrames.push({ opacity: minOpacity(), text: bodyOf()?.textContent ?? "" });
        if (performance.now() - finalStart < 260) requestAnimationFrame(sample);
        else resolve();
      };
      requestAnimationFrame(sample);
    });
    await waitFor(
      () => (bodyOf()?.textContent ?? "").includes("最终一段完整显示。"),
      "final chunk",
    );
    await waitFor(() => spans().length === 0, "completion clears reveal spans");
    const completed = {
      spans: bodyOf()?.querySelectorAll('[data-webui-reply-reveal]').length ?? 0,
      opacity: minOpacity(),
      text: bodyOf()?.textContent ?? "",
    };
    return {
      initialFrames,
      oldText,
      markdownFrames,
      markdown,
      maxActiveSpans,
      tailFrames,
      bulk,
      completed,
      finalFrames,
    };
  });

  // The first chunk fades in softly, and its text stays visible afterwards.
  expect(result.completed).toMatchObject({ spans: 0, opacity: 1 });
  expect(result.initialFrames.length).toBeGreaterThan(0);
  expect(result.initialFrames.some((entry) => entry.opacity < 0.95)).toBe(true);
  const visible = result.initialFrames.map(({ visibleGlyphs }) => visibleGlyphs);
  expect(visible).toContain(6);
  expect(new Set(visible.filter((n) => n > 0 && n < 6)).size).toBeGreaterThanOrEqual(2);
  expect(result.oldText).toContain("旧文字稳定。");
  expect(result.completed.text).toContain("旧文字稳定。");
  // Existing text stays in place, fully opaque, and is never wrapped by a new reveal.
  expect(
    result.markdownFrames.every(
      (entry) =>
        entry.oldTextConnected &&
        entry.oldParagraphStable &&
        entry.oldTextOpacity === 1 &&
        entry.oldTextSpans === 0,
    ),
  ).toBe(true);
  // Markdown and code render normally in the middle of a stream.
  expect(result.markdown).toMatchObject({ strong: "加粗", code: "行内代码", spans: 0 });
  expect(result.markdown.codeBlock).toContain("const x = 1;");
  // Markdown added mid-stream also ramps from translucent to fully opaque.
  expect(result.markdownFrames.some((entry) => entry.opacity < 0.95)).toBe(true);
  // Repeated chunks keep a bounded number of reveal nodes and clean up to zero.
  expect(result.maxActiveSpans).toBeGreaterThan(0);
  expect(result.maxActiveSpans).toBeLessThanOrEqual(256);
  expect(result.bulk).toMatchObject({ spans: 0 });
  expect(result.bulk.text).toContain("批量分片 29：保持节点数量有界。");
  expect(result.tailFrames.some(({ visible, opacity, shadow }) =>
    visible && opacity > 0 && opacity < 1 && shadow !== "none")).toBe(true);
  expect(result.tailFrames.some(({ continued, shadow, opacity }) =>
    continued && opacity === 1 && shadow !== "none")).toBe(true);
  expect(result.tailFrames.every(({ opacity, prefixReplayed }, i, frames) =>
    !prefixReplayed && (i === 0 || opacity >= frames[i - 1].opacity))).toBe(true);
  // The final chunk lands with DONE and is fully visible; no reveal span lingers.
  expect(result.completed.text).toContain("最终一段完整显示。");
  expect(result.finalFrames.some((entry) => entry.text.includes("最终一段完整显示。") && entry.opacity < 1)).toBe(false);
  await attachJsonEvidence("stream-fade-frames.json", {
    initialFrames: result.initialFrames,
    markdownFrames: result.markdownFrames,
    tailFrames: result.tailFrames,
    maxActiveSpans: result.maxActiveSpans,
    markdown: result.markdown,
    completed: result.completed,
  });
});

test("streaming code glows during append and restores syntax highlighting at completion", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await openApp(page);
  await startTurn(page, "A", "Write a JavaScript example");
  const append = (msg_content) => emitStream(page, "A", { dataJson: JSON.stringify({
    type: "agent_message_chunk", agent_message_chunk: { msg_id: "code-live", msg_content },
  }) });
  const code = page.locator('[data-webui-assistant-body="code-live"] .webui-code-block code');
  await append("Example:\n\n```js\nconst x = 1;");
  await expect(code).toContainText("const x = 1;");
  await append("\nconst y = x;");
  const tail = code.locator("[data-webui-reply-reveal]").filter({ hasText: "y" });
  await expect(tail).toHaveCSS("text-shadow", /rgba\(/u);
  await append("\n```");
  // While the provider pauses, the completed fence should already have its ink.
  await expect(code.locator(".hljs-keyword")).toHaveText(["const", "const"]);
  await expect(code.locator("[data-webui-reply-reveal]")).toHaveCount(0);
  await emitStream(page, "A", { dataJson: "[DONE]" });
  await expect(code).toHaveText("const x = 1;\nconst y = x;");
  await expect(code.locator("[data-webui-reply-reveal]")).toHaveCount(0);
});

test("streaming tool output glows only for the appended text in an open disclosure", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await openApp(page);
  await startTurn(page, "A", "Read the sample");
  const update = (tool_call_result_data) => emitAgentMessage(page, "A", {
    msg_id: "tool-live",
    tool_calls: [{ tool_name: "read", tool_call_id: "read-1", tool_call_status: 2,
      tool_call_args: '{"file_path":"example.txt"}', tool_call_result_data }],
  });
  await update("first line");
  const body = page.locator('[data-webui-assistant-body="tool-live"]');
  const process = body.getByTestId("turn-process-trigger");
  await expect(process).toBeVisible();
  if (await process.getAttribute("aria-expanded") === "false") await process.click();
  const group = body.locator(".activity-group-header");
  await expect(group).toBeVisible();
  if (await group.getAttribute("aria-expanded") === "false") await group.click();
  const row = body.locator('[data-webui-tool-call="read"]');
  await row.locator(".webui-tool-row-summary").click();
  const output = row.locator("pre").filter({ hasText: "first line" });
  await expect(output).toBeVisible();
  const runs = output.locator("[data-webui-reply-reveal]");
  await expect(runs).toHaveCount(0);
  await update("first line\nsecond line");
  await expect(output).toContainText("second line");
  await expect(runs.first()).toHaveCSS("text-shadow", /rgba\(/u);
  expect((await runs.allTextContents()).join("").trim()).toBe("second line");
  await emitStream(page, "A", { dataJson: "[DONE]" });
  await expect(output).toContainText("second line");
  await expect(runs).toHaveCount(0);
});

test("streaming text skips the fade under reduced motion", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await openApp(page);
  await startTurn(page, "A", "Stream with reduced motion");

  const result = await page.evaluate(async () => {
    const frame = (body) =>
      window.__fixture.emitStream("A", {
        dataJson: typeof body === "string" ? body : JSON.stringify(body),
      });
    const bodyOf = () => document.querySelector('[data-webui-assistant-body="reduced-motion-live"]');
    const waitFor = (check, label) =>
      new Promise((resolve, reject) => {
        const started = performance.now();
        const tick = () => {
          if (check()) return resolve();
          if (performance.now() - started > 8000) return reject(new Error(`timed out: ${label}`));
          requestAnimationFrame(tick);
        };
        requestAnimationFrame(tick);
      });
    frame({
      type: "agent_message",
      agent_message: { msg_id: "msg-user-reduced", msg_content: "Stream with reduced motion" },
    });
    frame({
      type: "agent_message_chunk",
      agent_message_chunk: {
        msg_id: "reduced-motion-live",
        msg_content: "减少动效下新文字立即完整显示。",
      },
    });
    await waitFor(
      () => bodyOf()?.textContent?.includes("减少动效下新文字立即完整显示。"),
      "reduced motion chunk",
    );
    const active = [...(bodyOf()?.querySelectorAll('[data-webui-reply-reveal]') ?? [])];
    const durations = active.map((span) => getComputedStyle(span).animationDuration);
    const opacities = active.map((span) => Number(getComputedStyle(span).opacity));
    await waitFor(
      () => (bodyOf()?.querySelectorAll('[data-webui-reply-reveal]').length ?? 0) === 0,
      "reduced motion cleanup",
    );
    return {
      durationSeconds: durations.map((value) => Number.parseFloat(value)),
      opacities,
      text: bodyOf()?.textContent ?? "",
      spans: bodyOf()?.querySelectorAll('[data-webui-reply-reveal]').length ?? 0,
    };
  });

  expect(result.durationSeconds.every((value) => value < 0.01)).toBe(true);
  expect(result.opacities.every((value) => value > 0.99)).toBe(true);
  expect(result.text).toContain("减少动效下新文字立即完整显示。");
  expect(result.spans).toBe(0);
});

test("interrupted streaming reveals all streamed text without a lingering fade", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await openApp(page);
  await startTurn(page, "A", "Stream until interrupted");

  const result = await page.evaluate(async () => {
    const frame = (body) =>
      window.__fixture.emitStream("A", {
        dataJson: typeof body === "string" ? body : JSON.stringify(body),
      });
    const bodyOf = () => document.querySelector('[data-webui-assistant-body="fade-interrupted"]');
    const waitFor = (check, label) =>
      new Promise((resolve, reject) => {
        const started = performance.now();
        const tick = () => {
          if (check()) return resolve();
          if (performance.now() - started > 8000) return reject(new Error(`timed out: ${label}`));
          requestAnimationFrame(tick);
        };
        requestAnimationFrame(tick);
      });
    frame({
      type: "agent_message",
      agent_message: { msg_id: "msg-user-interrupted", msg_content: "Stream until interrupted" },
    });
    frame({
      type: "agent_message_chunk",
      agent_message_chunk: {
        msg_id: "fade-interrupted",
        msg_content: "先输出一段文字。",
      },
    });
    await waitFor(() => bodyOf()?.textContent?.includes("先输出一段文字。"), "chunk");
    frame({
      type: "agent_message_chunk",
      agent_message_chunk: {
        msg_id: "fade-interrupted",
        msg_content: "中断前的最后一段文字。",
      },
    });
    await waitFor(
      () => bodyOf()?.textContent?.includes("中断前的最后一段文字。"),
      "second chunk",
    );
    const activeBefore = bodyOf()?.querySelectorAll('[data-webui-reply-reveal]').length ?? 0;
    frame({ type: "session.error", error: { message: "synthetic interruption" } });
    await waitFor(
      () => (bodyOf()?.querySelectorAll('[data-webui-reply-reveal]').length ?? 1) === 0,
      "interruption clears reveal spans",
    );
    return {
      activeBefore,
      activeAfter: bodyOf()?.querySelectorAll('[data-webui-reply-reveal]').length ?? 0,
      text: bodyOf()?.textContent ?? "",
      opacity: Number(getComputedStyle(bodyOf()).opacity),
    };
  });

  expect(result.activeBefore).toBeGreaterThan(0);
  expect(result.activeAfter).toBe(0);
  expect(result.text).toContain("先输出一段文字。");
  expect(result.text).toContain("中断前的最后一段文字。");
  expect(result.opacity).toBe(1);
});

test("ordered streamed thinking and quick asset reply stay soft across completion", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await openApp(page);
  await startTurn(page, "A", "Synthetic stream with file");
  await page.evaluate(() => {
    const emit = (message) => window.__fixture.emitStream("A", { dataJson: JSON.stringify({ type: "agent_message", agent_message: message }) });
    window.__fadeEmit = emit;
    window.__fadeSamples = [];
    const sample = () => {
      const body = document.querySelector('[data-webui-assistant-body="synthetic-fade"]');
      const spans = [...(body?.querySelectorAll('[data-webui-reply-reveal]') ?? [])];
      window.__fadeSamples.push({
        text: body?.textContent ?? "",
        opacity: spans.length ? Math.min(...spans.map((el) => Number(getComputedStyle(el).opacity))) : 1,
        thinking: spans.some((el) => Boolean(el.closest('[data-webui-thinking-block]'))),
        fileFading: spans.some((el) => (el.closest("code, a") ?? el).textContent.includes("report.md") &&
          Number(getComputedStyle(el).opacity) < 0.95),
      });
      if (window.__fadeSamples.length < 400) requestAnimationFrame(sample);
    };
    requestAnimationFrame(sample);
    emit({ msg_id: "synthetic-fade", thinking_content: "先分析问题。", parts: [{ id: "reason", type: "thinking", content: "先分析问题。" }] });
  });
  const body = page.locator('[data-webui-assistant-body="synthetic-fade"]');
  await expect(body).toContainText("先分析问题。");
  await expect.poll(() => page.evaluate(() => window.__fadeSamples.some((sample) => sample.thinking && sample.opacity < 0.95))).toBe(true);
  await page.waitForTimeout(260);
  const thinking = body.locator('[data-webui-thinking-block]').first();
  await expect(thinking.getByRole("region", { name: "思考过程" })).toBeVisible();
  await expect(thinking.getByRole("button", { name: "思考过程" })).toHaveAttribute("aria-expanded", "true");
  await expect(thinking.locator('[data-webui-reply-reveal]')).toHaveCount(0);
  await page.evaluate(async () => {
    window.__fadeEmit({ msg_id: "synthetic-fade", thinking_content: "先分析问题。", parts: [{ id: "reason", type: "thinking", content: "先分析问题。" }, { id: "reply", type: "text", content: "完成" }] });
    await new Promise((resolve, reject) => {
      const started = performance.now();
      const capture = () => {
        const span = document.querySelector('[data-webui-assistant-body="synthetic-fade"] [data-webui-message-kind="assistant"] [data-webui-reply-reveal]');
        const animation = span?.getAnimations()[0];
        if (animation) { animation.pause(); animation.currentTime = 50; return resolve(); }
        if (performance.now() - started > 1000) return reject(new Error("answer reveal did not start"));
        requestAnimationFrame(capture);
      };
      requestAnimationFrame(capture);
    });
  });
  const answer = body.locator('[data-webui-message-kind="assistant"]').last();
  const early = await answer.screenshot({ animations: "allow" });
  await page.evaluate(() => document.querySelector('[data-webui-assistant-body="synthetic-fade"] [data-webui-message-kind="assistant"] [data-webui-reply-reveal]')?.getAnimations()[0]?.play());
  await expect(answer.locator("[data-webui-reply-reveal]")).toHaveCount(0);
  const settled = await answer.screenshot({ animations: "allow" });
  const earlyPath = test.info().outputPath("answer-early.png");
  const settledPath = test.info().outputPath("answer-settled.png");
  await Promise.all([writeFile(earlyPath, early), writeFile(settledPath, settled)]);
  await test.info().attach("answer-early.png", { path: earlyPath, contentType: "image/png" });
  await test.info().attach("answer-settled.png", { path: settledPath, contentType: "image/png" });
  const changedPixels = await page.evaluate(async ([a, b]) => {
    const decode = async (base64) => createImageBitmap(await (await fetch(`data:image/png;base64,${base64}`)).blob());
    const [first, second] = await Promise.all([decode(a), decode(b)]);
    if (first.width !== second.width || first.height !== second.height) throw new Error("answer geometry changed");
    const canvas = document.createElement("canvas");
    canvas.width = first.width; canvas.height = first.height;
    const context = canvas.getContext("2d");
    context.drawImage(first, 0, 0);
    const before = context.getImageData(0, 0, canvas.width, canvas.height).data;
    context.clearRect(0, 0, canvas.width, canvas.height);
    context.drawImage(second, 0, 0);
    const after = context.getImageData(0, 0, canvas.width, canvas.height).data;
    let changed = 0;
    for (let i = 0; i < before.length; i += 4) if (before[i] !== after[i] || before[i + 1] !== after[i + 1] || before[i + 2] !== after[i + 2]) changed += 1;
    return changed;
  }, [early.toString("base64"), settled.toString("base64")]);
  expect(changedPixels).toBeGreaterThan(10);
  await page.evaluate(() => window.__fadeEmit({ msg_id: "synthetic-fade", thinking_content: "先分析问题。", parts: [{ id: "reason", type: "thinking", content: "先分析问题。" }, { id: "reply", type: "text", content: "完成，查看 `report.md`。<deliver-assets><media src=\"/synthetic/" }] }));
  await page.waitForTimeout(83);
  expect(await body.textContent()).not.toMatch(/deliver-assets|<media/u);
  await page.evaluate(() => {
    window.__fadeEmit({ msg_id: "synthetic-fade", thinking_content: "先分析问题。", parts: [{ id: "reason", type: "thinking", content: "先分析问题。" }, { id: "reply", type: "text", content: '完成，查看 `report.md`。<deliver-assets><media src="/synthetic/report.md" name="report.md" /></deliver-assets>' }] });
    window.__fixture.emitStream("A", { dataJson: "[DONE]" });
  });
  await expect(body).toContainText("report.md");
  await expect(body.getByTestId("delivered-assets-list")).toBeVisible();
  await page.waitForTimeout(300);
  const samples = await page.evaluate(() => window.__fadeSamples);
  expect(samples.some((sample) => sample.text.includes("完成") && sample.opacity < 0.95)).toBe(true);
  expect(samples.some((sample) => sample.fileFading)).toBe(true);
  expect(samples.every((sample) => !sample.text.includes("<deliver-assets") && !sample.text.includes("<media"))).toBe(true);
  await attachJsonEvidence("ordered-stream-samples.json", { changedPixels, samples });
});

test("returning to an active session does not replay old text", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await openApp(page);
  await startTurn(page, "A", "Switch while streaming");
  await page.evaluate(() => window.__fixture.emitStream("A", { dataJson: JSON.stringify({ type: "agent_message_chunk", agent_message_chunk: { msg_id: "switch-fade", msg_content: "旧内容保持稳定。" } }) }));
  await expect(page.getByText("旧内容保持稳定。")).toBeVisible();
  await page.waitForTimeout(300);
  await switchSession(page, "B");
  await expect(page.getByText("History B synthetic")).toBeVisible();
  await page.evaluate(() => {
    window.__replayed = false;
    const observer = new MutationObserver(() => {
      if (document.querySelector('[data-webui-assistant-body="switch-fade"] [data-webui-reply-reveal]')) window.__replayed = true;
    });
    observer.observe(document.body, { childList: true, subtree: true });
    window.__fadeObserver = observer;
  });
  await switchSession(page, "A");
  await expect(page.getByText("旧内容保持稳定。")).toBeVisible();
  await page.waitForTimeout(100);
  expect(await page.evaluate(() => { window.__fadeObserver.disconnect(); return window.__replayed; })).toBe(false);
  const appendFaded = await page.evaluate(async () => {
    window.__fixture.emitStream("A", { dataJson: JSON.stringify({ type: "agent_message_chunk", agent_message_chunk: { msg_id: "switch-fade", msg_content: "新内容继续。" } }) });
    return await new Promise((resolve) => {
      const started = performance.now();
      const sample = () => {
        const span = document.querySelector('[data-webui-assistant-body="switch-fade"] [data-webui-reply-reveal]');
        if (span && Number(getComputedStyle(span).opacity) < 0.95) return resolve(true);
        if (performance.now() - started > 1000) return resolve(false);
        requestAnimationFrame(sample);
      };
      requestAnimationFrame(sample);
    });
  });
  expect(appendFaded).toBe(true);
  await expect(page.getByText("旧内容保持稳定。新内容继续。")).toBeVisible();
});

test("stop control settles an active reveal without replay", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await openApp(page);
  await startTurn(page, "A", "Stop a synthetic stream");
  await page.evaluate(() => window.__fixture.emitStream("A", { dataJson: JSON.stringify({ type: "agent_message_chunk", agent_message_chunk: { msg_id: "stop-fade", msg_content: "停止前的合成文字。" } }) }));
  const body = page.locator('[data-webui-assistant-body="stop-fade"]');
  await expect(body).toContainText("停止前的合成文字。");
  await expect(body.locator("[data-webui-reply-reveal]").first()).toBeAttached();
  await page.getByRole("button", { name: "停止", exact: true }).click();
  await expect(body).toContainText("停止前的合成文字。");
  await expect(body.locator('[data-webui-reply-reveal]')).toHaveCount(0);
});

test("first answer arriving with DONE settles immediately after thinking", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await openApp(page);
  await startTurn(page, "A", "Quick synthetic answer");
  await page.evaluate(() => window.__fixture.emitStream("A", { dataJson: JSON.stringify({ type: "agent_message_chunk", agent_message_chunk: { msg_id: "quick-first", thinking_content: "先分析。" } }) }));
  await expect(page.locator('[data-webui-assistant-body="quick-first"]')).toContainText("先分析。");
  const faded = await page.evaluate(async () => {
    window.__fixture.emitStream("A", { dataJson: JSON.stringify({ type: "agent_message_chunk", agent_message_chunk: { msg_id: "quick-first", msg_content: "完成短句。" } }) });
    window.__fixture.emitStream("A", { dataJson: "[DONE]" });
    return await new Promise((resolve) => {
      const started = performance.now();
      const sample = () => {
        const span = document.querySelector('[data-webui-assistant-body="quick-first"] [data-webui-message-kind="assistant"] [data-webui-reply-reveal]');
        if (span && Number(getComputedStyle(span).opacity) < 0.95) return resolve(true);
        if (performance.now() - started > 800) return resolve(false);
        requestAnimationFrame(sample);
      };
      requestAnimationFrame(sample);
    });
  });
  expect(faded).toBe(false);
  await expect(page.locator('[data-webui-assistant-body="quick-first"]')).toContainText("完成短句。");
});

test("ordinary text and inline code survive ambiguous asset prefixes", async ({ page }) => {
  await openApp(page);
  await startTurn(page, "A", "Ordinary synthetic text");
  const emit = (chunk) => page.evaluate((value) => window.__fixture.emitStream("A", { dataJson: JSON.stringify({ type: "agent_message_chunk", agent_message_chunk: { msg_id: "plain-prefix", msg_content: value } }) }), chunk);
  await emit("数字 2 < 3，代码 `<media`，普通内容 <del");
  await emit("ight 继续显示。");
  const body = page.locator('[data-webui-assistant-body="plain-prefix"]');
  await expect(body).toContainText("数字 2 < 3，代码 <media，普通内容 <delight 继续显示。");
  await page.evaluate(() => window.__fixture.emitStream("A", { dataJson: "[DONE]" }));
  await expect(body).toContainText("<delight 继续显示。");
});

test("rapid asset completion never fades earlier answer text again", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await openApp(page);
  await startTurn(page, "A", "Synthetic rapid stream");
  await page.evaluate(async () => {
    const emit = (parts) => window.__fixture.emitStream("A", { dataJson: JSON.stringify({ type: "agent_message", agent_message: { msg_id: "rapid-no-replay", thinking_content: "先分析问题。", parts } }) });
    const reason = { id: "reason", type: "thinking", content: "先分析问题。" };
    window.__rapidSamples = [];
    const start = performance.now();
    const sample = () => {
      const body = document.querySelector('[data-webui-assistant-body="rapid-no-replay"]');
      const answer = body?.querySelector('[data-webui-message-kind="assistant"]');
      const walker = answer && document.createTreeWalker(answer, NodeFilter.SHOW_TEXT);
      let textNode;
      // The two glyphs may be separate runs. Track the first through every append.
      while (walker && (textNode = walker.nextNode()) && !textNode.textContent.includes("完")) {}
      let opacity = 1;
      for (let el = textNode?.parentElement; el && el !== answer; el = el.parentElement) opacity *= Number(getComputedStyle(el).opacity);
      window.__rapidSamples.push({ t: performance.now() - start, text: answer?.textContent ?? "", opacity: textNode ? opacity : null });
      if (performance.now() - start < 1200) requestAnimationFrame(sample);
    };
    requestAnimationFrame(sample);
    emit([reason]); await new Promise((r) => setTimeout(r, 100));
    emit([reason, { id: "reply", type: "text", content: "完成" }]); await new Promise((r) => setTimeout(r, 83));
    emit([reason, { id: "reply", type: "text", content: '完成，查看 `report.md`。<deliver-assets><media src="/synthetic/' }]); await new Promise((r) => setTimeout(r, 83));
    emit([reason, { id: "reply", type: "text", content: '完成，查看 `report.md`。<deliver-assets><media src="/synthetic/report.md" name="report.md" /></deliver-assets>' }]);
    window.__fixture.emitStream("A", { dataJson: "[DONE]" });
  });
  await page.waitForTimeout(750);
  const samples = await page.evaluate(() => window.__rapidSamples);
  await attachJsonEvidence("rapid-no-replay.json", samples);
  const observed = samples.filter((sample) => sample.opacity !== null);
  expect(observed.length).toBeGreaterThan(5);
  expect(observed.some(({ opacity }) => opacity > 0 && opacity < 1)).toBe(true);
  expect(observed.every((sample, index) => index === 0 || sample.opacity + 0.03 >= observed[index - 1].opacity)).toBe(true);
  expect(samples.every((sample) => !sample.text.includes("<deliver-assets") && !sample.text.includes("<media"))).toBe(true);
  await expect(page.locator('[data-webui-assistant-body="rapid-no-replay"]').getByTestId("delivered-assets-list")).toBeVisible();
});
