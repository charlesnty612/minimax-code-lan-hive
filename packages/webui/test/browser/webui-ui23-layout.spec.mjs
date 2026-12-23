// UI-23 C: the layout and touch behaviour of the built client for items 13–17
// and 19. Every assertion reads the real page after a user entry point; touch
// checks run in a context with hasTouch/isMobile so `hover: none` is genuine
// rather than emulated through CSS edits.

import { expect } from "@playwright/test";

import { configureFixture, openApp, test } from "./harness.mjs";

const LONG_SESSION_TITLE =
  "这是一个非常非常长的会话名称用于验证触摸设备上长名称不会遮住更多操作按钮";

function settingsDialog(page) {
  return page.locator('[role="dialog"][aria-label="设置"]');
}

async function openSettings(page) {
  await page.locator('[data-testid="sidebar-user-menu-trigger"]').click();
  await page.locator('[data-testid="user-menu-settings"]').click();
  await expect(settingsDialog(page)).toBeVisible();
}

async function openAgentsManagement(page) {
  await page.getByRole("button", { name: "插件" }).first().click();
  await page.getByTestId("plugin-manage-trigger").click();
  await page.locator(".webui-plugin-category-filter button", { hasText: "Agents" }).click();
}

function gridColumnCount(value) {
  return value.trim().split(/\s+/u).filter(Boolean).length;
}

test.describe("UI-23 C narrow layouts", () => {
  test("13: Agent page stacks list and detail by content width and keeps the edit dialog usable", async ({ page }, testInfo) => {
    await page.addInitScript(() => {
      window.__WEBUI_FIXTURE_SETUP__ ??= [];
      window.__WEBUI_FIXTURE_SETUP__.push(() => {
        window.__fixture.setPluginManagementResult("listAgents", {
          agents: [
            {
              name: "first-agent",
              displayName: "First Agent With A Long Name For The Narrow Column",
              description: "第一段描述用于确认窄屏下详情文字能够换行并完整阅读，不被右侧按钮或选中标记遮挡。",
              systemPrompt: "第一段系统提示词，包含一个非常非常长的路径 /synthetic/workspace/agents/first-agent/prompts/system.md 用于检查换行。",
              model: "stub-model",
            },
            {
              name: "second-agent",
              displayName: "Second Agent",
              description: "第二段描述 Synthetic second description",
              systemPrompt: "第二段系统提示词 Second prompt",
            },
          ],
        });
      });
    });
    await page.setViewportSize({ width: 1440, height: 900 });
    await openApp(page, "#session=A");
    await openAgentsManagement(page);

    const editor = page.locator(".webui-agent-editor");
    const list = page.locator(".webui-agent-list");
    const detail = page.locator(".webui-agent-detail");
    await expect(page.getByTestId("webui-agent-detail-name")).toHaveText("first-agent");

    const wide = await page.evaluate(() => {
      const editorNode = document.querySelector(".webui-agent-editor");
      const listNode = document.querySelector(".webui-agent-list");
      const detailNode = document.querySelector(".webui-agent-detail");
      const fieldsNode = document.querySelector(".webui-agent-fields");
      return {
        columns: getComputedStyle(editorNode).gridTemplateColumns,
        listRight: listNode.getBoundingClientRect().right,
        detailLeft: detailNode.getBoundingClientRect().left,
        fieldColumns: getComputedStyle(fieldsNode).gridTemplateColumns,
      };
    });
    expect(gridColumnCount(wide.columns)).toBe(2);
    expect(gridColumnCount(wide.fieldColumns)).toBe(2);
    expect(wide.listRight).toBeLessThanOrEqual(wide.detailLeft + 1);

    await page.setViewportSize({ width: 600, height: 900 });
    await expect.poll(() => editor.evaluate((node) => getComputedStyle(node).gridTemplateColumns))
      .toMatch(/^\S+$/u);
    const stacked = await page.evaluate(() => {
      const listNode = document.querySelector(".webui-agent-list");
      const detailNode = document.querySelector(".webui-agent-detail");
      const editorNode = document.querySelector(".webui-agent-editor");
      const listStyle = getComputedStyle(listNode);
      return {
        listBottom: listNode.getBoundingClientRect().bottom,
        detailTop: detailNode.getBoundingClientRect().top,
        listMaxHeight: listStyle.maxHeight,
        listOverflowY: listStyle.overflowY,
        editorOverflow: editorNode.scrollWidth - editorNode.clientWidth,
        detailOverflow: detailNode.scrollWidth - detailNode.clientWidth,
      };
    });
    expect(stacked.listBottom).toBeLessThanOrEqual(stacked.detailTop + 1);
    expect(stacked.listMaxHeight).toBe("220px");
    expect(["auto", "scroll"]).toContain(stacked.listOverflowY);
    expect(stacked.editorOverflow).toBeLessThanOrEqual(0);
    expect(stacked.detailOverflow).toBeLessThanOrEqual(0);

    await page.locator('[data-webui-agent-row="second-agent"] .webui-agent-list-item').click();
    const selectionDialog = page.getByRole("dialog", { name: "Agent" });
    await expect(selectionDialog).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(selectionDialog).toHaveCount(0);
    await expect(page.getByTestId("webui-agent-detail-name")).toHaveText("second-agent");
    await expect(page.getByTestId("webui-agent-detail-description")).toContainText("Synthetic second description");

    await page.setViewportSize({ width: 390, height: 844 });
    await expect.poll(() => page.locator(".webui-agent-fields").evaluate((node) => getComputedStyle(node).gridTemplateColumns))
      .toMatch(/^\S+$/u);
    const narrowFields = await page.evaluate(() => {
      const editorNode = document.querySelector(".webui-agent-editor");
      const detailNode = document.querySelector(".webui-agent-detail");
      const promptNode = document.querySelector('[data-testid="webui-agent-detail-prompt"]');
      return {
        editorOverflow: editorNode.scrollWidth - editorNode.clientWidth,
        detailOverflow: detailNode.scrollWidth - detailNode.clientWidth,
        promptOverflow: promptNode.scrollWidth - promptNode.clientWidth,
      };
    });
    expect(narrowFields.editorOverflow).toBeLessThanOrEqual(0);
    expect(narrowFields.detailOverflow).toBeLessThanOrEqual(0);
    expect(narrowFields.promptOverflow).toBeLessThanOrEqual(0);

    await page.getByRole("button", { name: "编辑" }).click();
    const dialog = page.getByRole("dialog", { name: "Agent" });
    await expect(dialog).toBeVisible();
    await expect(dialog.locator(".webui-agent-form")).toBeVisible();
    const dialogLayout = await dialog.evaluate((node) => {
      const rect = node.getBoundingClientRect();
      const form = node.querySelector(".webui-agent-form");
      const controls = [...node.querySelectorAll(".webui-agent-form input, .webui-agent-form textarea")];
      return {
        insideViewport: rect.left >= 0 && rect.right <= innerWidth && rect.top >= 0 && rect.bottom <= innerHeight,
        overflow: node.scrollWidth - node.clientWidth,
        singleColumn: getComputedStyle(form).gridTemplateColumns.trim().split(/\s+/u).length === 1,
        readableControls: controls.every((control) => control.getBoundingClientRect().width >= 240),
      };
    });
    expect(dialogLayout).toMatchObject({
      insideViewport: true,
      overflow: 0,
      singleColumn: true,
      readableControls: true,
    });
    await page.keyboard.press("Escape");
    await expect(dialog).toHaveCount(0);
    await page.screenshot({ path: testInfo.outputPath("agent-narrow.png"), fullPage: true });
  });

  test("14: IM channel list and detail switch by the narrowed width and return keeps the selection", async ({ page }, testInfo) => {
    await configureFixture(page, () => {
      window.__fixture.setResponse("listChannelConnections", {
        connections: [
          {
            connectionId: "a",
            channel: "wechat",
            agentName: "mavis",
            projectKey: null,
            state: "bound",
            binding: { bindingId: "binding-a", externalId: "wechat:a", currentSessionId: "s1" },
          },
          {
            connectionId: "b",
            channel: "feishu",
            agentName: "mavis",
            projectKey: null,
            state: "bound",
            binding: { bindingId: "binding-b", externalId: "feishu:b", label: "飞书 Bot B", currentSessionId: "s2" },
          },
        ],
      });
      window.__fixture.setResponse("getChannelMessageFilter", { mode: "full", includeToolSummary: false });
      window.__fixture.setResponse("checkChannelConfig", { configured: true });
    });
    await page.setViewportSize({ width: 1440, height: 900 });
    await openApp(page, "#session=A");
    await page.getByRole("button", { name: "远程", exact: true }).click();
    await page.getByText("接入 IM", { exact: true }).click();

    const panel = page.locator('[data-webui-component="channel-connect-panel"]');
    const list = page.locator('[data-webui-component="channel-connection-list"]');
    const detail = page.locator('[data-webui-component="channel-connection-detail"]');
    const back = page.locator('[data-webui-channel-detail-back="true"]');
    await expect(panel).toBeVisible();
    await expect(list).toBeVisible();
    await expect(detail).toBeVisible();
    await expect(back).toBeHidden();
    expect(await back.evaluate((node) => getComputedStyle(node).display)).toBe("none");
    const wide = await panel.evaluate((node) => {
      const listNode = node.querySelector('[data-webui-component="channel-connection-list"]');
      const detailNode = node.querySelector('[data-webui-component="channel-connection-detail"]');
      return {
        open: node.getAttribute("data-webui-channel-detail-open"),
        listRight: listNode.getBoundingClientRect().right,
        detailLeft: detailNode.getBoundingClientRect().left,
        overflow: node.scrollWidth - node.clientWidth,
      };
    });
    expect(wide.open).toBe("false");
    expect(wide.listRight).toBeLessThanOrEqual(wide.detailLeft + 1);
    expect(wide.overflow).toBeLessThanOrEqual(0);

    await page.setViewportSize({ width: 390, height: 844 });
    await expect(panel).toHaveAttribute("data-webui-channel-detail-open", "false");
    await expect(list).toBeVisible();
    await expect(detail).toBeHidden();
    await expect(page.locator('[data-webui-channel-row="b"]')).toBeVisible();
    expect(await page.locator('[data-webui-channel-row="b"]').getAttribute("aria-pressed")).toBe("false");

    await page.locator('[data-webui-channel-row="b"]').click();
    await expect(panel).toHaveAttribute("data-webui-channel-detail-open", "true");
    await expect(list).toBeHidden();
    await expect(detail).toBeVisible();
    await expect(back).toBeVisible();
    expect(await back.evaluate((node) => getComputedStyle(node).display)).toBe("inline-flex");
    await expect(detail).toContainText("飞书 Bot B");
    await expect(detail.locator('[data-webui-channel-unbind="true"]')).toBeVisible();
    const narrowDetail = await panel.evaluate((node) => ({
      detailOverflow: node.querySelector('[data-webui-component="channel-connection-detail"]').scrollWidth
        - node.querySelector('[data-webui-component="channel-connection-detail"]').clientWidth,
      panelOverflow: node.scrollWidth - node.clientWidth,
    }));
    expect(narrowDetail.detailOverflow).toBeLessThanOrEqual(0);
    expect(narrowDetail.panelOverflow).toBeLessThanOrEqual(0);
    await page.screenshot({ path: testInfo.outputPath("channel-narrow-detail.png"), fullPage: true });

    await back.click();
    await expect(panel).toHaveAttribute("data-webui-channel-detail-open", "false");
    await expect(list).toBeVisible();
    await expect(detail).toBeHidden();
    await expect(page.locator('[data-webui-channel-row="b"]')).toHaveAttribute("aria-pressed", "true");
    await page.locator('[data-webui-channel-row="a"]').click();
    await expect(detail).toContainText("ClawBot");
    await back.click();
    await expect(page.locator('[data-webui-channel-row="a"]')).toHaveAttribute("aria-pressed", "true");

    await page.setViewportSize({ width: 1280, height: 900 });
    await expect(panel).toHaveAttribute("data-webui-channel-detail-open", "false");
    await expect(list).toBeVisible();
    await expect(detail).toBeVisible();
    await expect(back).toBeHidden();
    await expect(page.locator('[data-webui-channel-row="a"]')).toHaveAttribute("aria-pressed", "true");
  });

  test("14b: creating a bot in the narrow channel flow opens its next step", async ({ page }, testInfo) => {
    await configureFixture(page, () => {
      window.__fixture.setResponse("listChannelConnections", { connections: [] });
      window.__fixture.setResponse("prepareChannelConnection", { success: true });
      window.__fixture.setResponse("startChannelWechatBind", {
        ok: true,
        sessionId: "qr-new-bot",
        qrContent: "https://example.invalid/qr-new-bot",
      });
      window.__fixture.setResponse("getChannelWechatBindStatus", { status: "pending" });
    });
    await page.setViewportSize({ width: 1440, height: 900 });
    await openApp(page, "#session=A");
    await page.getByRole("button", { name: "远程", exact: true }).click();
    await page.getByText("接入 IM", { exact: true }).click();
    await page.setViewportSize({ width: 390, height: 844 });

    const panel = page.locator('[data-webui-component="channel-connect-panel"]');
    const list = page.locator('[data-webui-component="channel-connection-list"]');
    const detail = page.locator('[data-webui-component="channel-connection-detail"]');
    const back = page.locator('[data-webui-channel-detail-back="true"]');
    await expect(panel).toHaveAttribute("data-webui-channel-detail-open", "false");
    await expect(list).toBeVisible();
    await expect(detail).toBeHidden();

    // The prepare answer stages the bot the runtime would return from the next
    // read; the list response is updated after the initial empty read so the
    // create path itself returns it.
    await page.evaluate(() => {
      window.__fixture.setResponse("listChannelConnections", {
        connections: [{
          connectionId: "created-bot",
          channel: "wechat",
          agentName: "mavis",
          projectKey: null,
          state: "configured",
          wechat: { name: "created-bot" },
        }],
      });
    });
    await page.locator('[data-webui-channel-new="true"]').click();
    await expect(page.getByRole("menu").first()).toBeVisible();
    await page.getByRole("menuitem", { name: "微信" }).click();

    await expect(panel).toHaveAttribute("data-webui-channel-detail-open", "true");
    await expect(list).toBeHidden();
    await expect(detail).toBeVisible();
    await expect(back).toBeVisible();
    expect(await back.evaluate((node) => getComputedStyle(node).display)).toBe("inline-flex");
    await expect(page.getByTestId("authorization-qr-code")).toBeVisible();
    await expect(detail).toContainText("扫描二维码绑定");
    await expect.poll(() => page.evaluate(() =>
      window.__fixture.requests.some((request) =>
        request.operation === "prepareChannelConnection" && request.body?.platform === "wechat",
      ),
    )).toBe(true);
    await page.screenshot({ path: testInfo.outputPath("channel-narrow-create-next-step.png"), fullPage: true });
  });

  test("14c: a create whose list refresh fails keeps the narrow list instead of opening an old bot", async ({ page }, testInfo) => {
    await configureFixture(page, () => {
      window.__fixture.setResponse("listChannelConnections", {
        connections: [
          {
            connectionId: "old-a",
            channel: "wechat",
            agentName: "mavis",
            projectKey: null,
            state: "bound",
            binding: { bindingId: "binding-old-a", externalId: "wechat:old-a", currentSessionId: "s1" },
          },
          {
            connectionId: "old-b",
            channel: "wechat",
            agentName: "mavis",
            projectKey: null,
            state: "bound",
            binding: { bindingId: "binding-old-b", externalId: "wechat:old-b", currentSessionId: "s2" },
          },
        ],
      });
      window.__fixture.setResponse("getChannelMessageFilter", { mode: "full", includeToolSummary: false });
      window.__fixture.setResponse("checkChannelConfig", { configured: true });
      window.__fixture.setResponse("prepareChannelConnection", { success: true });
    });
    await page.setViewportSize({ width: 1440, height: 900 });
    await openApp(page, "#session=A");
    await page.getByRole("button", { name: "远程", exact: true }).click();
    await page.getByText("接入 IM", { exact: true }).click();
    await page.setViewportSize({ width: 390, height: 844 });

    const panel = page.locator('[data-webui-component="channel-connect-panel"]');
    const list = page.locator('[data-webui-component="channel-connection-list"]');
    const detail = page.locator('[data-webui-component="channel-connection-detail"]');
    await expect(panel).toHaveAttribute("data-webui-channel-detail-open", "false");
    await expect(page.locator('[data-webui-channel-row="old-a"]')).toHaveAttribute("aria-pressed", "true");

    await page.evaluate(() => {
      window.__fixture.setResponse("listChannelConnections", {
        __fixtureRefusal: { code: "CHANNEL_LIST_FAILED", message: "读取 IM 接入列表失败" },
      });
    });
    await page.locator('[data-webui-channel-new="true"]').click();
    await expect(page.getByRole("menu").first()).toBeVisible();
    await page.getByRole("menuitem", { name: "微信" }).click();

    await expect.poll(() => page.evaluate(() =>
      window.__fixture.requests.some((request) =>
        request.operation === "prepareChannelConnection" && request.body?.platform === "wechat",
      ),
    )).toBe(true);
    await expect(panel).toHaveAttribute("data-webui-channel-detail-open", "false");
    await expect(list).toBeVisible();
    await expect(detail).toBeHidden();
    await expect(page.locator('[data-webui-channel-row="old-a"]')).toHaveAttribute("aria-pressed", "true");
    await expect(page.locator('[data-webui-channel-row="old-b"]')).toHaveAttribute("aria-pressed", "false");
    await expect(page.locator('[data-webui-toast-tone="error"]')).toContainText("读取 IM 接入列表失败");
    await page.screenshot({ path: testInfo.outputPath("channel-narrow-create-refresh-failed.png"), fullPage: true });

    await page.locator('[data-webui-channel-row="old-b"]').click();
    await expect(panel).toHaveAttribute("data-webui-channel-detail-open", "true");
    await expect(detail).toBeVisible();
    await expect(page.locator('[data-webui-channel-row="old-b"]')).toHaveAttribute("aria-pressed", "true");
  });

  test("14d: a create whose refresh omits the new bot keeps the narrow list and reports why", async ({ page }, testInfo) => {
    await configureFixture(page, () => {
      window.__fixture.setResponse("listChannelConnections", {
        connections: [
          {
            connectionId: "old-a",
            channel: "wechat",
            agentName: "mavis",
            projectKey: null,
            state: "bound",
            binding: { bindingId: "binding-old-a", externalId: "wechat:old-a", currentSessionId: "s1" },
          },
          {
            connectionId: "old-b",
            channel: "wechat",
            agentName: "mavis",
            projectKey: null,
            state: "bound",
            binding: { bindingId: "binding-old-b", externalId: "wechat:old-b", currentSessionId: "s2" },
          },
        ],
      });
      window.__fixture.setResponse("getChannelMessageFilter", { mode: "full", includeToolSummary: false });
      window.__fixture.setResponse("checkChannelConfig", { configured: true });
      window.__fixture.setResponse("prepareChannelConnection", { success: true });
    });
    await page.setViewportSize({ width: 1440, height: 900 });
    await openApp(page, "#session=A");
    await page.getByRole("button", { name: "远程", exact: true }).click();
    await page.getByText("接入 IM", { exact: true }).click();
    await page.setViewportSize({ width: 390, height: 844 });

    const panel = page.locator('[data-webui-component="channel-connect-panel"]');
    const list = page.locator('[data-webui-component="channel-connection-list"]');
    const detail = page.locator('[data-webui-component="channel-connection-detail"]');
    await expect(panel).toHaveAttribute("data-webui-channel-detail-open", "false");
    await expect(page.locator('[data-webui-channel-row="old-a"]')).toHaveAttribute("aria-pressed", "true");

    await page.locator('[data-webui-channel-new="true"]').click();
    await expect(page.getByRole("menu").first()).toBeVisible();
    await page.getByRole("menuitem", { name: "微信" }).click();

    await expect.poll(() => page.evaluate(() =>
      window.__fixture.requests.some((request) =>
        request.operation === "prepareChannelConnection" && request.body?.platform === "wechat",
      ),
    )).toBe(true);
    await expect(panel).toHaveAttribute("data-webui-channel-detail-open", "false");
    await expect(list).toBeVisible();
    await expect(detail).toBeHidden();
    await expect(page.locator('[data-webui-channel-row="old-a"]')).toHaveAttribute("aria-pressed", "true");
    await expect(page.locator('[data-webui-channel-row="old-b"]')).toHaveAttribute("aria-pressed", "false");
    await expect(page.locator('[data-webui-toast-tone="error"]')).toContainText(
      "创建 Bot 后未在列表中找到新连接，请重试。",
    );
    await page.screenshot({ path: testInfo.outputPath("channel-narrow-create-missing.png"), fullPage: true });
  });

  test("14e: a create that reuses an existing connection opens that exact bot on narrow screens", async ({ page }, testInfo) => {
    await configureFixture(page, () => {
      window.__fixture.setResponse("listChannelConnections", {
        connections: [
          {
            connectionId: "old-a",
            channel: "wechat",
            agentName: "mavis",
            projectKey: null,
            state: "bound",
            binding: { bindingId: "binding-old-a", externalId: "wechat:old-a", currentSessionId: "s1" },
          },
          {
            connectionId: "old-b",
            channel: "wechat",
            agentName: "mavis",
            projectKey: null,
            state: "configured",
          },
        ],
      });
      window.__fixture.setResponse("prepareChannelConnection", {
        success: true,
        connectionId: "old-b",
      });
      window.__fixture.setResponse("startChannelWechatBind", {
        ok: true,
        sessionId: "qr-reused-old-b",
        qrContent: "https://example.invalid/qr-reused-old-b",
      });
      window.__fixture.setResponse("getChannelWechatBindStatus", { status: "pending" });
      window.__fixture.setResponse("getChannelMessageFilter", { mode: "full", includeToolSummary: false });
      window.__fixture.setResponse("checkChannelConfig", { configured: true });
    });
    await page.setViewportSize({ width: 1440, height: 900 });
    await openApp(page, "#session=A");
    await page.getByRole("button", { name: "远程", exact: true }).click();
    await page.getByText("接入 IM", { exact: true }).click();
    await page.setViewportSize({ width: 390, height: 844 });

    const panel = page.locator('[data-webui-component="channel-connect-panel"]');
    const list = page.locator('[data-webui-component="channel-connection-list"]');
    const detail = page.locator('[data-webui-component="channel-connection-detail"]');
    const back = page.locator('[data-webui-channel-detail-back="true"]');
    await expect(panel).toHaveAttribute("data-webui-channel-detail-open", "false");
    await expect(page.locator('[data-webui-channel-row="old-a"]')).toHaveAttribute("aria-pressed", "true");

    await page.locator('[data-webui-channel-new="true"]').click();
    await expect(page.getByRole("menu").first()).toBeVisible();
    await page.getByRole("menuitem", { name: "微信" }).click();

    await expect.poll(() => page.evaluate(() =>
      window.__fixture.requests.filter((request) => request.operation === "startChannelWechatBind")
        .map((request) => request.body?.connectionId),
    )).toEqual(["old-b"]);
    await expect(panel).toHaveAttribute("data-webui-channel-detail-open", "true");
    await expect(list).toBeHidden();
    await expect(detail).toBeVisible();
    await expect(back).toBeVisible();
    expect(await back.evaluate((node) => getComputedStyle(node).display)).toBe("inline-flex");
    await expect(page.getByTestId("authorization-qr-code")).toBeVisible();
    await expect(detail).toContainText("扫描二维码绑定");
    await expect(page.locator('[data-webui-channel-row="old-b"]')).toHaveAttribute("aria-pressed", "true");
    await page.screenshot({ path: testInfo.outputPath("channel-narrow-create-reuse.png"), fullPage: true });
  });

  test("14f: a missing prepare target is not replaced by another new bot on narrow screens", async ({ page }, testInfo) => {
    await configureFixture(page, () => {
      window.__fixture.setResponse("listChannelConnections", {
        connections: [
          {
            connectionId: "old-a",
            channel: "wechat",
            agentName: "mavis",
            projectKey: null,
            state: "bound",
            binding: { bindingId: "binding-old-a", externalId: "wechat:old-a", currentSessionId: "s1" },
          },
          {
            connectionId: "old-b",
            channel: "wechat",
            agentName: "mavis",
            projectKey: null,
            state: "bound",
            binding: { bindingId: "binding-old-b", externalId: "wechat:old-b", currentSessionId: "s2" },
          },
        ],
      });
      window.__fixture.setResponse("prepareChannelConnection", {
        success: true,
        connectionId: "missing-target",
      });
      window.__fixture.setResponse("getChannelMessageFilter", { mode: "full", includeToolSummary: false });
      window.__fixture.setResponse("checkChannelConfig", { configured: true });
    });
    await page.setViewportSize({ width: 1440, height: 900 });
    await openApp(page, "#session=A");
    await page.getByRole("button", { name: "远程", exact: true }).click();
    await page.getByText("接入 IM", { exact: true }).click();
    await page.setViewportSize({ width: 390, height: 844 });

    const panel = page.locator('[data-webui-component="channel-connect-panel"]');
    const list = page.locator('[data-webui-component="channel-connection-list"]');
    const detail = page.locator('[data-webui-component="channel-connection-detail"]');
    await expect(panel).toHaveAttribute("data-webui-channel-detail-open", "false");
    await expect(page.locator('[data-webui-channel-row="old-a"]')).toHaveAttribute("aria-pressed", "true");

    await page.evaluate(() => {
      window.__fixture.setResponse("listChannelConnections", {
        connections: [
          {
            connectionId: "old-a",
            channel: "wechat",
            agentName: "mavis",
            projectKey: null,
            state: "bound",
            binding: { bindingId: "binding-old-a", externalId: "wechat:old-a", currentSessionId: "s1" },
          },
          {
            connectionId: "old-b",
            channel: "wechat",
            agentName: "mavis",
            projectKey: null,
            state: "bound",
            binding: { bindingId: "binding-old-b", externalId: "wechat:old-b", currentSessionId: "s2" },
          },
          {
            connectionId: "new-other",
            channel: "wechat",
            agentName: "mavis",
            projectKey: null,
            state: "configured",
          },
        ],
      });
    });
    await page.locator('[data-webui-channel-new="true"]').click();
    await expect(page.getByRole("menu").first()).toBeVisible();
    await page.getByRole("menuitem", { name: "微信" }).click();

    await expect.poll(() => page.evaluate(() =>
      window.__fixture.requests.some((request) =>
        request.operation === "prepareChannelConnection" && request.body?.platform === "wechat",
      ),
    )).toBe(true);
    await expect(panel).toHaveAttribute("data-webui-channel-detail-open", "false");
    await expect(list).toBeVisible();
    await expect(detail).toBeHidden();
    await expect(page.locator('[data-webui-channel-row="old-a"]')).toHaveAttribute("aria-pressed", "true");
    await expect(page.locator('[data-webui-channel-row="old-b"]')).toHaveAttribute("aria-pressed", "false");
    await expect(page.locator('[data-webui-channel-row="new-other"]')).toHaveAttribute("aria-pressed", "false");
    await expect(page.locator('[data-webui-toast-tone="error"]')).toContainText(
      "创建 Bot 后未在列表中找到新连接，请重试。",
    );
    expect(await page.evaluate(() =>
      window.__fixture.requests.filter((request) => request.operation === "startChannelWechatBind").length,
    )).toBe(0);
    await page.screenshot({ path: testInfo.outputPath("channel-narrow-create-missing-target.png"), fullPage: true });
  });

  test("15: remote control illustration follows the container and keeps pairing controls intact", async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await openApp(page, "#session=A");
    await page.getByRole("button", { name: "远程", exact: true }).click();
    const pageRoot = page.getByTestId("remote-page");
    const illustration = page.locator(".webui-remote-control-illustration");
    const phone = page.locator(".webui-remote-control-phone");
    const subtitle = page.getByText("通过 MiniMax App 访问此电脑，随时随地继续你的任务");
    const connect = page.getByTestId("rc-connect");
    const settingsEntry = page.getByTestId("remote-control-settings-entry");

    await expect(pageRoot).toBeVisible();
    await expect(subtitle).toBeVisible();
    await expect(connect).toBeVisible();
    await expect(settingsEntry).toBeVisible();
    await expect(illustration).toBeVisible();
    expect((await illustration.boundingBox()).width).toBeCloseTo(548, 0);
    expect((await phone.boundingBox()).width).toBeCloseTo(400, 0);
    await page.screenshot({ path: testInfo.outputPath("remote-wide.png"), fullPage: true });

    // Narrow window with the rail expanded: the column takes the width and
    // the illustration hides; the pairing copy and controls remain intact.
    await page.setViewportSize({ width: 1024, height: 900 });
    await expect(illustration).toBeHidden();
    await expect(subtitle).toBeVisible();
    await expect(connect).toBeVisible();
    await expect(settingsEntry).toBeVisible();
    const hiddenState = await pageRoot.evaluate((node) => ({
      overflow: node.scrollWidth - node.clientWidth,
      subtitleWidth: node.querySelector(".webui-remote-control-subtitle").getBoundingClientRect().width,
    }));
    expect(hiddenState.overflow).toBeLessThanOrEqual(0);
    expect(hiddenState.subtitleWidth).toBeGreaterThan(200);

    // Same page, narrower container: at 1280 with the 240px rail the page has
    // ~1040px, so the illustration takes its reduced form rather than the
    // fixed 548px block the viewport breakpoint used to force.
    await page.setViewportSize({ width: 1280, height: 900 });
    await expect(illustration).toBeVisible();
    await expect.poll(async () => (await illustration.boundingBox()).width).toBeCloseTo(360, 0);
    expect((await phone.boundingBox()).width).toBeCloseTo(260, 0);
    await expect(subtitle).toBeVisible();
    await expect(connect).toBeVisible();
    await expect(settingsEntry).toBeVisible();
    const collapsedState = await pageRoot.evaluate((node) => ({
      overflow: node.scrollWidth - node.clientWidth,
      cardWidth: node.querySelector(".webui-remote-control-card").getBoundingClientRect().width,
    }));
    expect(collapsedState.overflow).toBeLessThanOrEqual(0);
    expect(collapsedState.cardWidth).toBeGreaterThan(300);
    await page.screenshot({ path: testInfo.outputPath("remote-1280-shrunk.png"), fullPage: true });

    // Back to 1440: the full illustration returns.
    await page.setViewportSize({ width: 1440, height: 900 });
    await expect(illustration).toBeVisible();
    await expect.poll(async () => (await illustration.boundingBox()).width).toBeCloseTo(548, 0);

    // 1024 with the rail expanded leaves the page ~784px: below the
    // illustration threshold, so it hides while the controls stay.
    await page.setViewportSize({ width: 1024, height: 900 });
    await expect(illustration).toBeHidden();
    await settingsEntry.click();
    await expect(settingsDialog(page)).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(settingsDialog(page)).toHaveCount(0);
  });

  test("16: permission menu stays inside a narrow viewport, keeps warnings readable and closes with Escape", async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await openApp(page, "#session=A");
    const trigger = page.getByTestId("composer-permission-mode");
    await expect(trigger).toBeVisible();
    await trigger.click();
    let menu = page.locator(".webui-composer-permission-menu");
    await expect(menu).toBeVisible();
    const wideWidth = (await menu.boundingBox()).width;
    expect(wideWidth).toBeGreaterThanOrEqual(320);
    expect(wideWidth).toBeLessThanOrEqual(360);
    await page.keyboard.press("Escape");
    await expect(menu).toHaveCount(0);
    await expect(trigger).toBeFocused();

    await page.setViewportSize({ width: 320, height: 700 });
    await expect(trigger).toBeVisible();
    await trigger.click();
    menu = page.locator(".webui-composer-permission-menu");
    await expect(menu).toBeVisible();
    const geometry = await menu.evaluate((node) => {
      const rect = node.getBoundingClientRect();
      const options = [...node.querySelectorAll(".webui-composer-permission-option")].map((option) => {
        const copy = option.querySelector(".webui-composer-permission-copy");
        const description = option.querySelector(".webui-composer-permission-description");
        const box = option.getBoundingClientRect();
        const descBox = description.getBoundingClientRect();
        return {
          label: option.querySelector(".webui-composer-permission-label").textContent,
          description: description.textContent,
          descriptionWhiteSpace: getComputedStyle(description).whiteSpace,
          descriptionOverflowWrap: getComputedStyle(description).overflowWrap,
          optionInsideMenu: box.left >= rect.left - 1 && box.right <= rect.right + 1,
          descriptionInsideOption: descBox.left >= box.left - 1 && descBox.right <= box.right + 1,
          copyOverflow: copy.scrollWidth - copy.clientWidth,
        };
      });
      return {
        left: rect.left,
        right: rect.right,
        top: rect.top,
        bottom: rect.bottom,
        width: rect.width,
        viewportWidth: innerWidth,
        viewportHeight: innerHeight,
        horizontalOverflow: node.scrollWidth - node.clientWidth,
        verticalOverflow: node.scrollHeight - node.clientHeight,
        options,
      };
    });
    expect(geometry.left).toBeGreaterThanOrEqual(0);
    expect(geometry.right).toBeLessThanOrEqual(geometry.viewportWidth + 1);
    expect(geometry.top).toBeGreaterThanOrEqual(0);
    expect(geometry.bottom).toBeLessThanOrEqual(geometry.viewportHeight + 1);
    expect(geometry.width).toBeLessThanOrEqual(geometry.viewportWidth - 32 + 1);
    expect(geometry.horizontalOverflow).toBeLessThanOrEqual(0);
    expect(geometry.verticalOverflow).toBeLessThanOrEqual(0);
    expect(geometry.options).toHaveLength(3);
    for (const option of geometry.options) {
      expect(option.description.length).toBeGreaterThan(4);
      expect(option.descriptionWhiteSpace).toBe("normal");
      expect(option.descriptionOverflowWrap).toBe("anywhere");
      expect(option.optionInsideMenu).toBe(true);
      expect(option.descriptionInsideOption).toBe(true);
      expect(option.copyOverflow).toBeLessThanOrEqual(0);
    }
    await page.screenshot({ path: testInfo.outputPath("permission-menu-320.png"), fullPage: true });

    // The warning option keeps its distinct colour when chosen, and the
    // selection travels through the existing permission operation.
    const beforeWrites = await page.evaluate(() => window.__fixture.requests.filter((request) => request.operation === "setPermissionMode").length);
    await page.locator('.webui-composer-permission-option[data-permission-mode="bypassPermissions"]').click();
    await expect.poll(() => page.evaluate(() => window.__fixture.requests.filter((request) => request.operation === "setPermissionMode").at(-1)?.body?.mode)).toBe("bypassPermissions");
    await expect(trigger).toHaveClass(/webui-composer-permission-button--warning/);
    await expect(menu).toHaveCount(0);
    await trigger.click();
    await expect(menu).toBeVisible();
    const warningStyle = await page.locator('.webui-composer-permission-option[data-permission-mode="bypassPermissions"]').evaluate((option) => {
      const label = option.querySelector(".webui-composer-permission-label");
      return { checked: option.getAttribute("aria-checked"), color: getComputedStyle(label).color };
    });
    expect(warningStyle.checked).toBe("true");
    expect(warningStyle.color).not.toBe("rgba(0, 0, 0, 0)");
    await page.locator('.webui-composer-permission-option[data-permission-mode="default"]').click();
    await expect.poll(() => page.evaluate(() => window.__fixture.requests.filter((request) => request.operation === "setPermissionMode").at(-1)?.body?.mode)).toBe("default");
    await trigger.click();
    await expect(menu).toBeVisible();
    const afterWrites = await page.evaluate(() => window.__fixture.requests.filter((request) => request.operation === "setPermissionMode").length);
    expect(afterWrites).toBeGreaterThan(beforeWrites);
    await page.keyboard.press("Escape");
    await expect(menu).toHaveCount(0);
    await expect(trigger).toBeFocused();
    expect(await page.evaluate(() => window.__fixture.requests.filter((request) => request.operation === "setPermissionMode").length)).toBe(afterWrites);
  });

  for (const theme of ["light", "dark"]) {
    test(`17: settings app-mode cards wrap to one column and keep copy clear of the marker in ${theme}`, async ({ page }, testInfo) => {
      await page.addInitScript((value) => localStorage.setItem("webui-theme", value), theme);
      await page.setViewportSize({ width: 1440, height: 900 });
      await openApp(page, "#session=A");
      await openSettings(page);

      const coding = page.getByTestId("app-mode-option-coding");
      const work = page.getByTestId("app-mode-option-work");
      await expect(coding).toBeVisible();
      await expect(work).toBeVisible();
      const wide = await page.evaluate(() => {
        const options = [...document.querySelectorAll('[data-testid^="app-mode-option-"]:not([data-testid$="-title"]):not([data-testid$="-description"]):not([data-testid$="-radio"])')];
        return options.map((node) => {
          const rect = node.getBoundingClientRect();
          return { x: rect.x, y: rect.y, width: rect.width, height: rect.height };
        });
      });
      expect(wide).toHaveLength(2);
      expect(Math.abs(wide[0].y - wide[1].y)).toBeLessThanOrEqual(1);
      expect(wide[1].x).toBeGreaterThan(wide[0].x);

      await page.setViewportSize({ width: 480, height: 844 });
      await expect.poll(() => page.evaluate(() => {
        const options = [...document.querySelectorAll('[data-testid^="app-mode-option-"]:not([data-testid$="-title"]):not([data-testid$="-description"]):not([data-testid$="-radio"])')];
        const first = options[0].getBoundingClientRect();
        const second = options[1].getBoundingClientRect();
        return second.top >= first.bottom - 1;
      })).toBe(true);
      const narrow = await page.evaluate(() => {
        const options = [...document.querySelectorAll('[data-testid^="app-mode-option-"]:not([data-testid$="-title"]):not([data-testid$="-description"]):not([data-testid$="-radio"])')];
        const read = (node) => {
          const rect = node.getBoundingClientRect();
          const title = node.querySelector("strong");
          const description = node.querySelector('[data-testid$="-description"]');
          const radio = node.querySelector('[data-testid$="-radio"]');
          const titleRect = title.getBoundingClientRect();
          const descriptionRect = description.getBoundingClientRect();
          const radioRect = radio.getBoundingClientRect();
          const intersects = (a, b) => a.left < b.right - 0.5 && a.right > b.left + 0.5
            && a.top < b.bottom - 0.5 && a.bottom > b.top + 0.5;
          return {
            width: rect.width,
            height: rect.height,
            descriptionText: description.textContent,
            descriptionWhiteSpace: getComputedStyle(description).whiteSpace,
            descriptionOverflow: description.scrollWidth - description.clientWidth,
            titleOverflow: title.scrollWidth - title.clientWidth,
            titleInsideCard: titleRect.left >= rect.left - 1 && titleRect.right <= rect.right + 1,
            descriptionInsideCard: descriptionRect.left >= rect.left - 1 && descriptionRect.right <= rect.right + 1,
            radioOverlapsTitle: intersects(radioRect, titleRect),
            radioOverlapsDescription: intersects(radioRect, descriptionRect),
            radioInsideCard: radioRect.left >= rect.left - 1 && radioRect.right <= rect.right + 1,
          };
        };
        const container = document.querySelector(".webui-mode-options");
        return {
          columns: getComputedStyle(container).gridTemplateColumns,
          cards: options.map(read),
          overflow: container.scrollWidth - container.clientWidth,
          dialogOverflow: document.querySelector('[role="dialog"][aria-label="设置"]').scrollWidth
            - document.querySelector('[role="dialog"][aria-label="设置"]').clientWidth,
        };
      });
      expect(narrow.overflow).toBeLessThanOrEqual(0);
      expect(narrow.dialogOverflow).toBeLessThanOrEqual(0);
      expect(narrow.cards).toHaveLength(2);
      for (const card of narrow.cards) {
        expect(card.width).toBeGreaterThan(200);
        expect(card.descriptionWhiteSpace).toBe("normal");
        expect(card.descriptionOverflow).toBeLessThanOrEqual(0);
        expect(card.titleOverflow).toBeLessThanOrEqual(0);
        expect(card.titleInsideCard).toBe(true);
        expect(card.descriptionInsideCard).toBe(true);
        expect(card.radioOverlapsTitle).toBe(false);
        expect(card.radioOverlapsDescription).toBe(false);
        expect(card.radioInsideCard).toBe(true);
        expect(card.height).toBeGreaterThanOrEqual(118);
      }
      expect(narrow.cards[0].descriptionText).toBe("保留技术细节与开发工具");
      expect(narrow.cards[1].descriptionText).toBe("同样强大，减少技术细节干扰");

      await work.click();
      await expect(work).toHaveAttribute("aria-checked", "true");
      await expect(coding).toHaveAttribute("aria-checked", "false");
      await coding.click();
      await expect(coding).toHaveAttribute("aria-checked", "true");
      await page.screenshot({ path: testInfo.outputPath(`settings-mode-${theme}.png`), fullPage: true });
    });
  }
});

test.describe("UI-23 C touch and hover row actions", () => {
  test("19: touch reveals session and Agent actions, opens menus without selecting a row, and long names stay clear", async ({ page, browser }, testInfo) => {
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
      await configureFixture(touchPage, () => {
        const longA = {
          sessionId: "A",
          agentName: "synthetic-A",
          title: "这是一个非常非常长的会话名称用于验证触摸设备上长名称不会遮住更多操作按钮",
          createdAt: 1_700_000_000_000,
          updatedAt: 1_700_000_000_001,
          workspaceDir: "/synthetic/workspace",
        };
        const longB = {
          sessionId: "B",
          agentName: "synthetic-B",
          title: "另一个同样非常长的会话名称用于验证触摸设备上更多菜单不会误触选中整行",
          createdAt: 1_700_000_000_001,
          updatedAt: 1_700_000_000_002,
          workspaceDir: "/synthetic/workspace",
        };
        window.__fixture.setSessions([longA, longB]);
        window.__fixture.setTree({ sessions: [{ session: longA, childSessions: [] }], hasMore: false });
        window.__fixture.setProjects([{
          projectId: 1,
          projectKind: "workspace",
          workspaceDir: "/synthetic/workspace",
          pinned: false,
          hidden: false,
          orderIndex: 0,
          recentAtMs: 1_700_000_000_001,
          latestActivityAtMs: 1_700_000_000_001,
          sessionCount: 2,
        }]);
        window.__fixture.setPluginManagementResult("listAgents", {
          agents: [
            {
              name: "worker",
              displayName: "这是一个非常非常长的 Agent 名称用于验证触摸设备上操作按钮不被遮挡",
              description: "Synthetic worker",
              agentRole: "worker",
            },
            { name: "other", displayName: "Other Agent", description: "Synthetic other" },
          ],
        });
        window.__fixture.setSidebarState({
          pins: [
            { item_type: "agent", id: "agent:worker", agent: { name: "agent:worker", displayName: "Worker Agent" } },
          ],
          sections: {
            sections: [],
            assignments: {},
            projectAssignments: {},
            collapsed: {},
            sessionOrder: {},
            pinnedFrom: { sessions: {}, projects: {} },
            blockOrder: ["pinned"],
            imported: true,
          },
        });
      });
      await openApp(touchPage, "#session=B");
      const media = await touchPage.evaluate(() => ({
        hoverNone: window.matchMedia("(hover: none)").matches,
        coarse: window.matchMedia("(pointer: coarse)").matches,
        hoverHover: window.matchMedia("(hover: hover)").matches,
      }));
      expect(media).toEqual({ hoverNone: true, coarse: true, hoverHover: false });

      await touchPage.getByRole("button", { name: "展开导航栏" }).click();
      const rail = touchPage.locator('[data-webui-shell-region="rail"]:visible');
      await expect(rail).toBeVisible();

      const rowA = touchPage.locator('div:has(> [data-webui-session-link="A"])').first();
      const rowB = touchPage.locator('div:has(> [data-webui-session-link="B"])').first();
      const actionsA = rowA.locator(".webui-session-row-actions");
      await expect(actionsA).toBeVisible();
      await expect.poll(() => actionsA.evaluate((node) => ({
        opacity: getComputedStyle(node).opacity,
        pointerEvents: getComputedStyle(node).pointerEvents,
      }))).toEqual({ opacity: "1", pointerEvents: "auto" });
      const titleGeometry = await rowA.evaluate((row) => {
        const link = row.querySelector('[data-webui-session-link="A"]');
        const title = link.querySelector("span.min-w-0.flex-1.truncate") ?? link.querySelector(".webui-motion-feedback-padding > span");
        const actions = row.querySelector(".webui-session-row-actions");
        const titleStyle = getComputedStyle(title);
        const titleRect = title.getBoundingClientRect();
        const actionsRect = actions.getBoundingClientRect();
        return {
          paddingRight: titleStyle.paddingRight,
          contentRight: titleRect.right - Number.parseFloat(titleStyle.paddingRight),
          actionsLeft: actionsRect.left,
          titleText: title.textContent,
        };
      });
      expect(titleGeometry.paddingRight).toBe("88px");
      expect(titleGeometry.contentRight).toBeLessThanOrEqual(titleGeometry.actionsLeft + 1);
      expect(titleGeometry.titleText.length).toBeGreaterThan(20);

      await rowB.locator('button[title="更多操作"]').tap();
      const menu = touchPage.getByRole("menu").first();
      await expect(menu).toBeVisible();
      await expect(touchPage).toHaveURL(/#session=B$/u);
      await expect(touchPage.locator('[data-webui-session-layout="true"]')).toBeVisible();
      await touchPage.screenshot({ path: testInfo.outputPath("touch-session-menu.png"), fullPage: true });
      await touchPage.locator('[data-webui-shell-region="rail"]:visible').tap({ position: { x: 4, y: 4 } });
      await expect(menu).toHaveCount(0);

      const pinnedAgentRow = touchPage.locator(".webui-pinned-agent-row").first();
      const pinnedAgentActions = pinnedAgentRow.locator(".webui-session-row-actions");
      await expect(pinnedAgentActions).toBeVisible();
      await expect.poll(() => pinnedAgentActions.evaluate((node) => ({
        opacity: getComputedStyle(node).opacity,
        pointerEvents: getComputedStyle(node).pointerEvents,
      }))).toEqual({ opacity: "1", pointerEvents: "auto" });
      await pinnedAgentRow.locator('button[title="更多操作"]').tap();
      await expect(touchPage.getByRole("menu").first()).toBeVisible();
      await expect(touchPage).toHaveURL(/#session=B$/u);
      await touchPage.locator('[data-webui-shell-region="rail"]:visible').tap({ position: { x: 4, y: 4 } });
      await expect(touchPage.getByRole("menu").first()).toHaveCount(0);

      await touchPage.getByRole("button", { name: "插件" }).first().click();
      await touchPage.touchscreen.tap(370, 400);
      await expect(touchPage.getByRole("button", { name: "关闭导航栏" })).toHaveCount(0);
      await touchPage.getByTestId("plugin-manage-trigger").click();
      await touchPage.locator(".webui-plugin-category-filter button", { hasText: "Agents" }).click();
      const agentRow = touchPage.locator('[data-webui-agent-row="worker"]');
      const agentActions = agentRow.locator(".webui-agent-row-actions");
      await expect(agentRow).toBeVisible();
      await expect(agentActions).toBeVisible();
      await expect.poll(() => agentActions.evaluate((node) => ({
        opacity: getComputedStyle(node).opacity,
        pointerEvents: getComputedStyle(node).pointerEvents,
      }))).toEqual({ opacity: "1", pointerEvents: "auto" });
      const agentGeometry = await agentRow.evaluate((row) => {
        const item = row.querySelector(".webui-agent-list-item");
        const title = item.querySelector("span.min-w-0.flex-1.truncate");
        const actions = row.querySelector(".webui-agent-row-actions");
        const titleRect = title.getBoundingClientRect();
        const actionsRect = actions.getBoundingClientRect();
        return {
          itemPaddingRight: getComputedStyle(item).paddingRight,
          titleRight: titleRect.right,
          actionsLeft: actionsRect.left,
          titleText: title.textContent,
        };
      });
      expect(agentGeometry.itemPaddingRight).toBe("64px");
      expect(agentGeometry.titleRight).toBeLessThanOrEqual(agentGeometry.actionsLeft + 1);
      expect(agentGeometry.titleText.length).toBeGreaterThan(20);
      await touchPage.screenshot({ path: testInfo.outputPath("touch-agent-actions.png"), fullPage: true });
      await agentRow.locator('[data-webui-agent-pin="worker"]').tap();
      await expect.poll(() => touchPage.evaluate(() =>
        window.__fixture.requests.some((request) => request.operation === "pinSidebarItem"),
      )).toBe(true);
      await expect(touchPage.getByRole("dialog")).toHaveCount(0);

      // Desktop with a precise hover keeps the resting hidden state and
      // reveals the same actions on hover and keyboard focus.
      await page.setViewportSize({ width: 1440, height: 900 });
      await openApp(page, "#session=A");
      const desktopRow = page.locator('div:has(> [data-webui-session-link="A"])').first();
      const desktopActions = desktopRow.locator(".webui-session-row-actions");
      await expect.poll(() => desktopActions.evaluate((node) => getComputedStyle(node).opacity)).toBe("0");
      await desktopRow.hover();
      await expect.poll(() => desktopActions.evaluate((node) => ({
        opacity: getComputedStyle(node).opacity,
        pointerEvents: getComputedStyle(node).pointerEvents,
      }))).toEqual({ opacity: "1", pointerEvents: "auto" });
    } finally {
      await context.close();
    }
  });
});
