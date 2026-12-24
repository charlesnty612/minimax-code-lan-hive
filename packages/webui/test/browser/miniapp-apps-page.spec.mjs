// The unified 应用 page in the built client: stack and grid presentations over
// the same real Mini App listing and Launchpad commands.
//
// The fixture stands in for the host, so this proves the assembled client's
// rendering, navigation and command wiring; the real host chain is covered by
// the miniapp integration suites.

import { expect } from "@playwright/test";

import { configureFixture, openApp, test } from "./harness.mjs";

const APPS = [
  {
    pluginId: "demo.nodes",
    displayName: "节点画布",
    description: "在画布上连接文本、图片和视频工作流",
    iconUrl: "/mavis/api/file/preview?path=%2Fplugins%2Fnodes%2Ficon.svg",
    source: "local",
    runtime: { kind: "process", status: "stopped" },
  },
  {
    pluginId: "demo.cutline",
    displayName: "Cutline",
    description: "剪辑视频，添加字幕、动效与调色",
    source: "official",
    runtime: { kind: "process", status: "running" },
  },
  {
    pluginId: "demo.disk",
    displayName: "磁盘透视",
    description: "查找大文件、重复文件和磁盘占用",
    runtime: { kind: "process", status: "stopped" },
  },
  {
    pluginId: "demo.mail",
    displayName: "邮箱工作台",
    description: "集中阅读邮件，管理草稿与附件",
    runtime: { kind: "process", status: "stopped" },
  },
  {
    pluginId: "demo.bot",
    displayName: "MiniMax Bot",
    description: "组建团队，让多个 Bot 协作完成任务",
    runtime: { kind: "process", status: "stopped" },
  },
];

async function openAppsPage(page, hash = "#session=A") {
  await openApp(page, hash);
  await page.getByRole("button", { name: "应用", exact: true }).click();
  await expect(page.getByTestId("miniapp-apps-page")).toBeVisible();
}

async function switchMode(page, mode) {
  await page.getByTestId(`miniapp-mode-${mode}`).click();
  await expect(page.getByTestId("miniapp-apps-page")).toHaveAttribute("data-mode", mode);
}

test("the unified apps page switches between stack and grid while keeping the selected app", async ({ page }) => {
  await page.route("**/workspace-file?*", (route) =>
    route.fulfill({
      status: 200,
      contentType: "image/svg+xml",
      body: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 40 40"><rect width="40" height="40" rx="10" fill="#3d6bf5"/></svg>',
    }),
  );
  await configureFixture(page, () => {
    window.__WEBUI_FIXTURE_SETUP__ ??= [];
    window.__WEBUI_FIXTURE_SETUP__.push(() => {
      window.__fixture.setResponse("listMiniApps", { miniApps: [{'pluginId': 'demo.nodes', 'displayName': '节点画布', 'description': '在画布上连接文本、图片和视频工作流', 'iconUrl': '/mavis/api/file/preview?path=%2Fplugins%2Fnodes%2Ficon.svg', 'source': 'local', 'runtime': {'kind': 'process', 'status': 'stopped'}}, {'pluginId': 'demo.cutline', 'displayName': 'Cutline', 'description': '剪辑视频，添加字幕、动效与调色', 'source': 'official', 'runtime': {'kind': 'process', 'status': 'running'}}, {'pluginId': 'demo.disk', 'displayName': '磁盘透视', 'description': '查找大文件、重复文件和磁盘占用', 'runtime': {'kind': 'process', 'status': 'stopped'}}, {'pluginId': 'demo.mail', 'displayName': '邮箱工作台', 'description': '集中阅读邮件，管理草稿与附件', 'runtime': {'kind': 'process', 'status': 'stopped'}}, {'pluginId': 'demo.bot', 'displayName': 'MiniMax Bot', 'description': '组建团队，让多个 Bot 协作完成任务', 'runtime': {'kind': 'process', 'status': 'stopped'}}] });
    });
  });
  await openAppsPage(page);

  // The default presentation is the five-card stack, in real catalogue order.
  await expect(page.getByTestId("miniapp-apps-page")).toHaveAttribute("data-mode", "stack");
  await expect(page.getByTestId("miniapp-stack-layout")).toBeVisible();
  await expect(page.locator('[data-testid^="miniapp-stack-card-"]')).toHaveCount(5);
  await expect(page.getByTestId("miniapp-stack-meta")).toContainText("节点画布");
  const center = page.getByTestId("miniapp-stack-card-demo.nodes");
  await expect(center).toHaveAttribute("data-offset", "0");
  await expect(center).toContainText("节点画布");
  await expect(page.getByTestId("miniapp-app-icon-cover-demo.nodes")).toBeVisible();
  await expect(page.getByTestId("miniapp-stack-dock")).toBeVisible();
  // The reference window at 125% scale has only ~640 CSS pixels of
  // height. Shrink the stage, not the controls; clipping cannot pass.
  for (const viewport of [{ width: 1280, height: 640 }, { width: 1440, height: 900 }]) {
    await page.setViewportSize(viewport);
    await expect(page.getByTestId("miniapp-stack-open")).toBeInViewport({ ratio: 1 });
    await expect(page.getByTestId("miniapp-stack-dock")).toBeInViewport({ ratio: 1 });
    const layout = page.getByTestId("miniapp-stack-layout");
    await expect.poll(() => layout.evaluate((el) => el.scrollHeight - el.clientHeight)).toBeLessThanOrEqual(1);
    await expect.poll(() => center.evaluate((card) =>
      card.getBoundingClientRect().bottom <= document.querySelector(".webui-miniapp-stack-meta").getBoundingClientRect().top,
    )).toBe(true);
  }
  // Selection changes move the same card node, so the shared disclosure
  // contract can animate its transform rather than swapping nodes in place.
  const transition = await center.evaluate((element) => getComputedStyle(element).transitionProperty);
  expect(transition).toContain("transform");

  const checkLift = async (card, zoom) => {
    await page.emulateMedia({ reducedMotion: "no-preference" });
    await page.mouse.move(1, 1);
    const top = async () => (await card.boundingBox()).y;
    const { x, y: rest, width, height } = await card.boundingBox();
    await page.mouse.move(x + width / 2, rest + height - 1);
    await expect.poll(async () => (await card.boundingBox()).width).toBeCloseTo(width * zoom, 0);
    expect(await top()).toBeLessThan(rest);
    await card.hover();
    await expect.poll(async () => (await card.boundingBox()).width).toBeCloseTo(width * zoom, 0);
    await card.locator('button[aria-haspopup="menu"]').hover();
    await expect.poll(top).toBeCloseTo(rest, 0);
    await page.emulateMedia({ reducedMotion: "reduce" });
    await card.hover();
    expect(await top()).toBeCloseTo(rest, 0);
    await page.mouse.move(1, 1);
  };
  await checkLift(center, 1.032);

  // The side card click and the arrow share one selection; the fan rotates.
  const [sideTab] = await Promise.all([
    page.waitForEvent("popup"), page.getByTestId("miniapp-stack-card-demo.cutline").click(),
  ]);
  await expect(sideTab).toHaveURL(/\/miniapp\?.*plugin=demo\.cutline&session=A/);
  await sideTab.close();
  await expect(page.getByTestId("miniapp-stack-meta")).toContainText("Cutline");
  await expect(page.getByTestId("miniapp-stack-card-demo.cutline")).toHaveAttribute("data-offset", "0");
  await page.getByTestId("miniapp-stack-next").click();
  await expect(page.getByTestId("miniapp-stack-meta")).toContainText("磁盘透视");
  await page.getByTestId("miniapp-dock-demo.mail").click();
  await expect(page.getByTestId("miniapp-stack-meta")).toContainText("邮箱工作台");

  // Switching to grid keeps the selection; switching back shows it again.
  await switchMode(page, "grid");
  await expect(page.getByTestId("miniapp-grid-layout")).toBeVisible();
  await expect(page.locator(".webui-miniapp-card-item")).toHaveCount(5);
  await checkLift(page.getByTestId("miniapp-app-demo.mail").locator("article"), 1.018);
  await expect(page.getByTestId("miniapp-app-demo.mail")).toContainText("邮箱工作台");
  await switchMode(page, "stack");
  await expect(page.getByTestId("miniapp-stack-meta")).toContainText("邮箱工作台");
  await expect(page.getByTestId("miniapp-stack-card-demo.mail")).toHaveAttribute("data-offset", "0");

  // The page does not scroll sideways at the desktop viewport.
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1)).toBe(true);
});

test("empty, single and many apps render honestly, and themes and narrow viewports adapt", async ({ page }) => {
  await configureFixture(page, () => {
    window.__WEBUI_FIXTURE_SETUP__ ??= [];
    window.__WEBUI_FIXTURE_SETUP__.push(() => {
      window.__fixture.setResponse("listMiniApps", { miniApps: [] });
      window.__fixture.setResponse("listMiniAppLaunchpad", { creations: [] });
    });
  });
  await openAppsPage(page);
  await expect(page.getByTestId("miniapp-stack-empty")).toContainText("暂无已安装的 Mini App");
  await switchMode(page, "grid");
  await expect(page.getByTestId("miniapp-grid-empty")).toContainText("暂无已安装的 Mini App");
  await expect(page.getByTestId("miniapp-create-composer")).toBeVisible();

  // One app: the centre card is alone and the arrows have nothing to cycle.
  const single = [{ pluginId: "demo.only", displayName: "唯一应用", description: "只有一个应用", source: "local", runtime: { kind: "process", status: "stopped" } }];
  await page.evaluate((miniApps) => window.__fixture.setResponse("listMiniApps", { miniApps }), single);
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await switchMode(page, "stack");
  await expect(page.locator('[data-testid^="miniapp-stack-card-"]')).toHaveCount(1);
  await expect(page.getByTestId("miniapp-stack-next")).toBeDisabled();
  await expect(page.getByTestId("miniapp-stack-prev")).toBeDisabled();

  // Many apps: five cards are visible in the fan while the dock names them all.
  const many = Array.from({ length: 8 }, (_, index) => ({
    pluginId: `demo.many${index}`,
    displayName: `应用 ${index}`,
    description: `第 ${index} 个应用`,
    runtime: { kind: "process", status: index === 0 ? "running" : "stopped" },
  }));
  await page.evaluate((miniApps) => window.__fixture.setResponse("listMiniApps", { miniApps }), many);
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await expect.poll(() => page.locator('[data-testid^="miniapp-stack-card-"]').count()).toBe(8);
  const visibleOffsets = await page.locator('[data-testid^="miniapp-stack-card-"]').evaluateAll((cards) =>
    cards.filter((card) => getComputedStyle(card).opacity !== "0").map((card) => card.getAttribute("data-offset")),
  );
  expect(visibleOffsets.sort((left, right) => Number(left) - Number(right))).toEqual(["-2", "-1", "0", "1", "2"]);
  await expect(page.locator('[data-testid^="miniapp-dock-"]')).toHaveCount(8);
  const stackFocusability = await page.locator('[data-testid^="miniapp-stack-card-"]').evaluateAll((cards) =>
    cards.map((card) => ({
      hidden: card.getAttribute("aria-hidden") === "true",
      pickTabIndex: card.querySelector(".webui-miniapp-stack-card-pick")?.tabIndex ?? null,
    })),
  );
  expect(stackFocusability.filter((card) => card.hidden).length).toBeGreaterThan(0);
  expect(stackFocusability.filter((card) => card.hidden).every((card) => card.pickTabIndex === -1)).toBe(true);
  expect(stackFocusability.filter((card) => !card.hidden && card.pickTabIndex !== null).every((card) => card.pickTabIndex === 0)).toBe(true);

  // Dark theme keeps the surface painted and the grid readable.
  await page.evaluate(() => {
    localStorage.setItem("webui-theme", "dark");
    document.documentElement.classList.remove("light");
    document.documentElement.classList.add("dark");
  });
  await switchMode(page, "grid");
  await expect(page.locator(".webui-miniapp-card-item")).toHaveCount(8);
  const darkBackground = await page.getByTestId("miniapp-apps-page").evaluate((element) => getComputedStyle(element).backgroundColor);
  expect(darkBackground).not.toBe("rgba(0, 0, 0, 0)");

  // Narrow viewport: one grid column and no horizontal overflow in either mode.
  await page.setViewportSize({ width: 390, height: 800 });
  const narrowGrid = await page.getByTestId("miniapp-grid-layout").evaluate((element) => ({
    columns: getComputedStyle(element.querySelector(".webui-miniapp-grid")).gridTemplateColumns.split(" ").filter(Boolean).length,
    overflow: document.documentElement.scrollWidth <= window.innerWidth + 1,
  }));
  expect(narrowGrid.columns).toBe(1);
  const scroller = page.getByTestId("miniapp-grid-layout");
  await expect(scroller).toHaveCSS("scrollbar-width", "none");
  await scroller.hover();
  await page.mouse.wheel(0, 350);
  await expect.poll(() => scroller.evaluate((el) => el.scrollTop)).toBeGreaterThan(0);
  await switchMode(page, "stack");
  const narrowOverflow = await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1);
  expect(narrowOverflow).toBe(true);
});

test("the grid composer creates an app, suggests ideas and maintains creation records", async ({ page }) => {
  await configureFixture(page, () => {
    window.__WEBUI_FIXTURE_SETUP__ ??= [];
    window.__WEBUI_FIXTURE_SETUP__.push(() => {
      window.__fixture.setResponse("listMiniApps", { miniApps: [{'pluginId': 'demo.nodes', 'displayName': '节点画布', 'description': '在画布上连接文本、图片和视频工作流', 'source': 'local', 'runtime': {'kind': 'process', 'status': 'stopped'}}, {'pluginId': 'demo.cutline', 'displayName': 'Cutline', 'description': '剪辑视频，添加字幕、动效与调色', 'source': 'official', 'runtime': {'kind': 'process', 'status': 'running'}}] });
      window.__fixture.setResponse("listMiniAppLaunchpad", { creations: [] });
      window.__fixture.setResponse("startMiniAppCreation", {
        id: "creation-1",
        pluginId: "created.weekly",
        requirements: "把会议记录整理成周报",
        status: "building",
        createdAt: 1_700_000_000_000,
      });
      window.__fixture.setResponse("suggestMiniAppCreationIdeas", {
        ideas: [
          {
            title: "周报整理",
            subtitle: "从会议记录生成周报",
            requirements: "把会议记录整理成周报",
            sourceSessionId: "A",
            sourceTitle: "Synthetic session A",
          },
        ],
      });
      window.__fixture.setResponse("stopMiniAppCreation", { success: true });
    });
  });
  await openAppsPage(page);

  // The stack header's create action lands on the grid's direct composer.
  await page.getByTestId("miniapp-launchpad-open").click();
  await expect(page.getByTestId("miniapp-apps-page")).toHaveAttribute("data-mode", "grid");
  await expect(page.getByRole("heading", { name: "想做一个什么应用？" })).toBeVisible();
  const textarea = page.getByTestId("miniapp-launchpad-requirements");
  await textarea.fill("把会议记录整理成周报");
  await page.getByTestId("miniapp-launchpad-create").click();
  await expect
    .poll(() => page.evaluate(() => window.__fixture.requests.filter((request) => request.operation === "startMiniAppCreation").length))
    .toBe(1);
  const creationBody = await page.evaluate(
    () => window.__fixture.requests.find((request) => request.operation === "startMiniAppCreation")?.body,
  );
  expect(creationBody.requirements).toBe("把会议记录整理成周报");
  // Creating updates the records list without opening it or taking focus.
  await expect(page.getByTestId("miniapp-creation-records")).toHaveCount(0);
  expect(
    await page.evaluate(() =>
      document.activeElement?.closest('[data-testid="miniapp-creation-records"]') === null,
    ),
  ).toBe(true);
  await page.getByTestId("miniapp-records-toggle").click();
  const recordsDialog = page.getByTestId("miniapp-creation-records");
  await expect(recordsDialog).toBeVisible();
  await expect(recordsDialog).toContainText("创建记录");
  await expect(page.getByTestId("miniapp-launchpad-item-creation-1")).toContainText("把会议记录整理成周报");
  await expect(page.getByTestId("miniapp-launchpad-item-creation-1")).toContainText("创建中");

  // Stop the creation record from its own action.
  await page.getByTestId("miniapp-launchpad-stop-creation-1").click();
  await expect
    .poll(() => page.evaluate(() => window.__fixture.requests.filter((request) => request.operation === "stopMiniAppCreation").length))
    .toBe(1);
  await page.keyboard.press("Escape");
  await expect(recordsDialog).toBeHidden();

  // Ideas come from recent conversations, and one idea starts a creation.
  await page.getByTestId("miniapp-launchpad-suggest-ideas").click();
  await expect(page.getByTestId("miniapp-launchpad-ideas")).toContainText("周报整理");
  await expect(page.getByTestId("miniapp-launchpad-ideas")).toContainText("Synthetic session A");
  await page.getByTestId("miniapp-launchpad-idea-create-0").click();
  await expect
    .poll(() => page.evaluate(() => window.__fixture.requests.filter((request) => request.operation === "startMiniAppCreation").length))
    .toBe(2);
  const ideaBody = await page.evaluate(
    () => window.__fixture.requests.filter((request) => request.operation === "startMiniAppCreation")[1]?.body,
  );
  expect(ideaBody.sourceSessionId).toBe("A");
  await expect(page.getByTestId("miniapp-launchpad-publish")).toBeVisible();
});

test("the grid composer explains failed or empty inspiration and retries after a failure", async ({ page }) => {
  await configureFixture(page, () => {
    window.__WEBUI_FIXTURE_SETUP__ ??= [];
    window.__WEBUI_FIXTURE_SETUP__.push(() => {
      window.__fixture.setResponse("listMiniApps", { miniApps: [] });
      window.__fixture.setResponse("listMiniAppLaunchpad", { creations: [] });
      window.__fixture.refuseOperation(
        "suggestMiniAppCreationIdeas",
        "failed",
        "Mini App Launchpad refused: failed",
      );
    });
  });
  await openAppsPage(page);
  await switchMode(page, "grid");
  const suggest = page.getByTestId("miniapp-launchpad-suggest-ideas");
  await suggest.click();

  // The technical refusal is not shown; the person gets an actionable message
  // and the same control stays available for a retry.
  const refused = page.getByTestId("miniapp-launchpad-error");
  await expect(refused).toContainText("暂时无法生成建议，请检查模型连接后重试。");
  await expect(refused).not.toContainText("Mini App Launchpad refused: failed");
  await expect(refused).toHaveAttribute("data-webui-toast-tone", "error");
  await expect(page.getByTestId("miniapp-launchpad-ideas")).toHaveCount(0);
  await expect(suggest).toBeEnabled();

  // Retrying after the failure succeeds.
  await page.evaluate(() => {
    window.__fixture.allowOperation("suggestMiniAppCreationIdeas");
    window.__fixture.setResponse("suggestMiniAppCreationIdeas", {
      ideas: [
        {
          title: "周报整理",
          subtitle: "从会议记录生成周报",
          requirements: "把会议记录整理成周报",
          sourceSessionId: "A",
          sourceTitle: "Synthetic session A",
        },
      ],
    });
  });
  await suggest.click();
  await expect(page.getByTestId("miniapp-launchpad-ideas")).toContainText("周报整理");

  // With no qualifying recent conversation the page says so instead of doing nothing.
  await page.evaluate(() =>
    window.__fixture.setResponse("suggestMiniAppCreationIdeas", { ideas: [] }),
  );
  await suggest.click();
  await expect(page.getByTestId("miniapp-launchpad-ideas")).toHaveCount(0);
  await expect(page.getByTestId("miniapp-launchpad-ideas-empty")).toContainText(
    "近期对话里还没有可生成的新灵感，先聊几句再试。",
  );
});

test("app actions open, stop, update, enable, disable and uninstall with other-client protection", async ({ page }) => {
  page.on("dialog", (dialog) => void dialog.accept());
  await configureFixture(page, () => {
    window.__WEBUI_FIXTURE_SETUP__ ??= [];
    window.__WEBUI_FIXTURE_SETUP__.push(() => {
      window.__fixture.setResponse("listMiniApps", {
        miniApps: [
          {
            pluginId: "demo.alpha",
            displayName: "Alpha",
            description: "可打开的应用",
            source: "local",
            runtime: { kind: "process", status: "stopped" },
          },
          {
            pluginId: "demo.shared",
            displayName: "共享应用",
            description: "另一个客户端正在运行",
            runtime: { kind: "process", status: "stopped", ownership: "other-client", ownerClient: "electron" },
          },
          {
            pluginId: "demo.update",
            displayName: "可更新应用",
            description: "有可用更新",
            source: "official",
            updateAvailable: true,
            runtime: { kind: "process", status: "stopped" },
          },
          {
            pluginId: "demo.off",
            displayName: "已停用应用",
            description: "已停用的应用",
            source: "local",
            enabled: false,
            runtime: { kind: "process", status: "stopped" },
          },
        ],
      });
      window.__fixture.setResponse("openMiniApp", {
        pluginId: "demo.alpha",
        viewUrl: window.location.origin + "/__miniapp-apps-stub",
      });
      window.__fixture.setResponse("restartMiniApp", {
        pluginId: "demo.alpha",
        viewUrl: window.location.origin + "/__miniapp-apps-stub",
      });
    });
  });
  await page.route("**/__miniapp-apps-stub*", (route) =>
    route.fulfill({ status: 200, contentType: "text/html", body: "<p>Apps page mini app</p>" }),
  );
  await openAppsPage(page);
  await switchMode(page, "grid");

  // Another client's ownership is reported before open and disables the open
  // action, while the stop command that ends it stays reachable.
  const shared = page.getByTestId("miniapp-app-demo.shared");
  await expect(shared).toContainText("其他客户端运行中");
  await expect(shared.getByTestId("miniapp-app-primary-demo.shared")).toBeDisabled();
  await shared.locator('button[aria-haspopup="menu"]').click();
  await expect(page.getByRole("menuitem", { name: "其他客户端运行中" })).toBeDisabled();
  await page.getByRole("menuitem", { name: "停止" }).click();
  await expect
    .poll(() => page.evaluate(() => window.__fixture.requests.some((request) => request.operation === "stopMiniApp" && request.body.pluginId === "demo.shared")))
    .toBe(true);

  // Update asks for confirmation and reaches the update operation.
  const updatable = page.getByTestId("miniapp-app-demo.update");
  await updatable.locator('button[aria-haspopup="menu"]').click();
  await page.getByRole("menuitem", { name: "更新" }).click();
  await expect
    .poll(() => page.evaluate(() => window.__fixture.requests.some((request) => request.operation === "updateMiniApp" && request.body.pluginId === "demo.update")))
    .toBe(true);

  // Restart is reachable from the same menu and its result is accepted.
  const alphaForRestart = page.getByTestId("miniapp-app-demo.alpha");
  await alphaForRestart.locator('button[aria-haspopup="menu"]').click();
  await page.getByTestId("miniapp-app-restart-demo.alpha").click();
  await expect
    .poll(() => page.evaluate(() => window.__fixture.requests.some((request) => request.operation === "restartMiniApp" && request.body.pluginId === "demo.alpha")))
    .toBe(true);

  // Disabled apps explain themselves and the switch enables them on the local path.
  const disabled = page.getByTestId("miniapp-app-demo.off");
  await expect(disabled.getByTestId("miniapp-app-status-demo.off")).toHaveAttribute("data-status", "disabled");
  await expect(disabled).toContainText("已停用");
  await disabled.getByRole("switch", { name: /^启用/u }).click();
  await expect
    .poll(() => page.evaluate(() => window.__fixture.requests.some((request) => request.operation === "pluginManagement" && request.body?.action === "enablePlugin" && request.body?.input?.pluginName === "demo.off")))
    .toBe(true);

  // The grid's explicit action keeps the catalogue open.
  const [tab] = await Promise.all([
    page.waitForEvent("popup"), page.getByTestId("miniapp-app-primary-demo.alpha").click(),
  ]);
  await expect(tab).toHaveURL(/\/miniapp\?.*plugin=demo\.alpha&session=A/);
  await tab.close();
  await expect(page.getByTestId("miniapp-grid-layout")).toBeVisible();
  const alphaAgain = page.getByTestId("miniapp-app-demo.alpha");
  await alphaAgain.locator('button[aria-haspopup="menu"]').click();
  await page.getByRole("menuitem", { name: "卸载" }).click();
  await expect
    .poll(() => page.evaluate(() => window.__fixture.requests.some((request) => request.operation === "pluginManagement" && request.body?.action === "uninstallPlugin" && request.body?.input?.pluginName === "demo.alpha")))
    .toBe(true);
});

test("slow listing centres the stack indicator and keeps the grid skeleton decorative", async ({ page }) => {
  await configureFixture(page, () => {
    window.__WEBUI_FIXTURE_SETUP__ ??= [];
    window.__WEBUI_FIXTURE_SETUP__.push(() => {
      window.__fixture.setResponse("listMiniApps", {
        miniApps: [
          {
            pluginId: "demo.nodes",
            displayName: "节点画布",
            description: "在画布上连接文本、图片和视频工作流",
            source: "local",
            runtime: { kind: "process", status: "stopped" },
          },
        ],
      });
      window.__fixture.delayNext("listMiniApps", {});
    });
  });
  await openAppsPage(page);
  await expect(page.getByTestId("miniapp-stack-loading")).toBeVisible();
  await expect(page.getByRole("heading", { name: "应用", exact: true })).toBeVisible();
  const geometry = await page.evaluate(() => {
    const loading = document.querySelector('[data-testid="miniapp-stack-loading"]');
    const body = document.querySelector(".webui-miniapp-apps-body");
    const header = document.querySelector(".webui-miniapp-apps-header");
    const indicator = loading.querySelector(".webui-feedback--busy");
    const lr = loading.getBoundingClientRect();
    const br = body.getBoundingClientRect();
    const ir = indicator.getBoundingClientRect();
    const hr = header.getBoundingClientRect();
    return {
      loadingCenterX: lr.left + lr.width / 2,
      loadingCenterY: lr.top + lr.height / 2,
      bodyCenterX: br.left + br.width / 2,
      bodyCenterY: br.top + br.height / 2,
      indicatorCenterX: ir.left + ir.width / 2,
      indicatorCenterY: ir.top + ir.height / 2,
      headerTop: hr.top,
      headerHeight: hr.height,
    };
  });
  expect(Math.abs(geometry.loadingCenterX - geometry.bodyCenterX)).toBeLessThanOrEqual(1);
  expect(Math.abs(geometry.loadingCenterY - geometry.bodyCenterY)).toBeLessThanOrEqual(1);
  expect(Math.abs(geometry.indicatorCenterX - geometry.bodyCenterX)).toBeLessThanOrEqual(2);
  expect(Math.abs(geometry.indicatorCenterY - geometry.bodyCenterY)).toBeLessThanOrEqual(2);

  await switchMode(page, "grid");
  await expect(page.getByTestId("miniapp-apps-loading")).toBeVisible();
  const skeleton = await page.evaluate(() => {
    const status = document.querySelector('[data-testid="miniapp-apps-loading-status"]');
    const grid = document.querySelector('[data-testid="miniapp-apps-loading"]');
    return {
      text: status?.textContent?.trim(),
      insideHidden: Boolean(status?.closest('[aria-hidden="true"]')),
      gridHidden: grid?.getAttribute("aria-hidden"),
    };
  });
  expect(skeleton).toEqual({
    text: "正在加载应用…",
    insideHidden: false,
    gridHidden: "true",
  });

  await page.evaluate(() =>
    window.__fixture.resolveAllPending("listMiniApps", {}, {
      miniApps: [
        {
          pluginId: "demo.nodes",
          displayName: "节点画布",
          description: "在画布上连接文本、图片和视频工作流",
          source: "local",
          runtime: { kind: "process", status: "stopped" },
        },
      ],
    }),
  );
  await expect(page.getByTestId("miniapp-app-demo.nodes")).toBeVisible();
  await expect(page.getByTestId("miniapp-apps-loading")).toHaveCount(0);
  await expect(page.getByTestId("miniapp-apps-loading-status")).toHaveCount(0);
  const headerAfter = await page.locator(".webui-miniapp-apps-header").evaluate((el) => {
    const rect = el.getBoundingClientRect();
    return { top: rect.top, height: rect.height };
  });
  expect(headerAfter).toEqual({ top: geometry.headerTop, height: geometry.headerHeight });
});

test("a failed listing is an error state with retry and keeps old rows when a refresh fails", async ({ page }) => {
  await configureFixture(page, () => {
    window.__WEBUI_FIXTURE_SETUP__ ??= [];
    window.__WEBUI_FIXTURE_SETUP__.push(() => {
      window.__fixture.setResponse("listMiniApps", {
        miniApps: [
          {
            pluginId: "demo.nodes",
            displayName: "节点画布",
            description: "在画布上连接文本、图片和视频工作流",
            source: "local",
            runtime: { kind: "process", status: "stopped" },
          },
        ],
      });
      window.__fixture.refuseOperation("listMiniApps", "runtime_error", "连接断开");
    });
  });
  await openAppsPage(page);
  await expect(page.getByTestId("miniapp-stack-error")).toContainText("应用列表加载失败：连接断开");
  await expect(page.getByTestId("miniapp-stack-retry")).toBeVisible();
  await expect(page.getByTestId("miniapp-stack-empty")).toHaveCount(0);
  await switchMode(page, "grid");
  await expect(page.getByTestId("miniapp-grid-error")).toContainText("应用列表加载失败：连接断开");
  await expect(page.getByTestId("miniapp-grid-retry")).toBeVisible();
  await expect(page.getByTestId("miniapp-grid-empty")).toHaveCount(0);

  await page.evaluate(() => window.__fixture.allowOperation("listMiniApps"));
  await page.getByTestId("miniapp-grid-retry").click();
  await expect(page.getByTestId("miniapp-app-demo.nodes")).toBeVisible();
  await expect(page.getByTestId("miniapp-grid-error")).toHaveCount(0);

  await page.evaluate(() => window.__fixture.refuseOperation("listMiniApps", "runtime_error", "连接断开"));
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await expect(page.getByTestId("miniapp-app-demo.nodes")).toBeVisible();
  await expect(page.getByTestId("miniapp-grid-error")).toHaveCount(0);
  await page.evaluate(() => window.__fixture.allowOperation("listMiniApps"));
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await expect(page.getByTestId("miniapp-app-demo.nodes")).toBeVisible();
});

test("creation records open in a dialog without moving the page and keep focus and scroll", async ({ page }) => {
  await configureFixture(page, () => {
    window.__WEBUI_FIXTURE_SETUP__ ??= [];
    window.__WEBUI_FIXTURE_SETUP__.push(() => {
      const shared = "同一前缀".repeat(40);
      window.__fixture.setResponse("listMiniApps", {
        miniApps: [
          {
            pluginId: "demo.nodes",
            displayName: "节点画布",
            description: "在画布上连接文本、图片和视频工作流",
            source: "local",
            runtime: { kind: "process", status: "stopped" },
          },
          {
            pluginId: "demo.cutline",
            displayName: "Cutline",
            description: "剪辑视频，添加字幕、动效与调色",
            source: "official",
            runtime: { kind: "process", status: "running" },
          },
          ...Array.from({ length: 8 }, (_, index) => ({
            pluginId: `demo.extra${index}`,
            displayName: `扩展应用 ${index}`,
            description: `第 ${index} 个扩展应用`,
            source: "local",
            runtime: { kind: "process", status: "stopped" },
          })),
        ],
      });
      window.__fixture.setResponse("listMiniAppLaunchpad", {
        creations: [
          {
            id: "creation-interrupted",
            pluginId: "created.one",
            title: shared,
            status: "interrupted",
            createdAt: 1_700_000_000_000,
          },
          {
            id: "creation-building",
            pluginId: "created.two",
            title: shared,
            status: "building",
            createdAt: 1_700_000_060_000,
          },
          ...Array.from({ length: 6 }, (_, index) => ({
            id: `creation-ready-${index}`,
            pluginId: `created.ready${index}`,
            title: `历史记录 ${index}`,
            status: "ready",
            createdAt: 1_699_999_000_000 - index * 60_000,
          })),
        ],
      });
      window.__fixture.setResponse("getMiniAppCreation", {
        id: "creation-interrupted",
        pluginId: "created.one",
        requirements: `${shared}甲结尾A${"甲".repeat(120)}`,
        status: "interrupted",
        createdAt: 1_700_000_000_000,
      });
    });
  });
  await openAppsPage(page);
  await switchMode(page, "grid");
  const grid = page.getByTestId("miniapp-grid-layout");
  await grid.evaluate((el) => {
    el.scrollTop = 200;
  });
  await expect.poll(() => grid.evaluate((el) => el.scrollTop)).toBeGreaterThan(0);
  const gridScrollBefore = await grid.evaluate((el) => el.scrollTop);
  const windowScrollBefore = await page.evaluate(() => window.scrollY);
  const toggle = page.getByTestId("miniapp-records-toggle");
  await toggle.click();
  const dialog = page.getByTestId("miniapp-creation-records");
  await expect(dialog).toBeVisible();
  await expect(dialog.getByRole("heading", { name: "创建记录" })).toBeVisible();
  expect(await grid.evaluate((el) => el.scrollTop)).toBe(gridScrollBefore);
  expect(await page.evaluate(() => window.scrollY)).toBe(windowScrollBefore);

  // The list scrolls inside the dialog while its header stays in place.
  const list = page.getByTestId("miniapp-launchpad-list");
  await expect.poll(() => list.evaluate((el) => el.scrollHeight - el.clientHeight)).toBeGreaterThan(0);
  await list.evaluate((el) => {
    el.scrollTop = el.scrollHeight;
  });
  await expect.poll(() => list.evaluate((el) => el.scrollTop)).toBeGreaterThan(0);
  await expect(dialog.getByRole("heading", { name: "创建记录" })).toBeVisible();

  const shared = "同一前缀".repeat(40);
  const interrupted = page.getByTestId("miniapp-launchpad-item-creation-interrupted");
  const building = page.getByTestId("miniapp-launchpad-item-creation-building");
  await interrupted.scrollIntoViewIfNeeded();
  await expect(interrupted.locator("strong")).toHaveText(shared);
  await expect(building.locator("strong")).toHaveText(shared);
  await expect(interrupted.locator("time")).toHaveText(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/);
  expect(await interrupted.locator("time").textContent()).not.toBe(
    await building.locator("time").textContent(),
  );
  await expect(interrupted.getByTestId("miniapp-launchpad-stop-creation-interrupted")).toHaveCount(0);
  await expect(interrupted.getByTestId("miniapp-launchpad-remove-creation-interrupted")).toBeVisible();
  await expect(building.getByTestId("miniapp-launchpad-stop-creation-building")).toBeVisible();
  await expect(building.getByTestId("miniapp-launchpad-remove-creation-building")).toBeVisible();

  await interrupted.getByTestId("miniapp-launchpad-detail-toggle-creation-interrupted").click();
  await expect
    .poll(() =>
      page.evaluate(() =>
        window.__fixture.requests.some(
          (request) =>
            request.operation === "getMiniAppCreation" &&
            request.body?.creationId === "creation-interrupted",
        ),
      ),
    )
    .toBe(true);
  const detail = interrupted.getByTestId("miniapp-launchpad-detail-creation-interrupted");
  await expect(detail).toContainText("甲结尾A");
  expect(await detail.locator("p").evaluate((el) => el.textContent.length)).toBeGreaterThan(160);
  await expect(
    interrupted.getByTestId("miniapp-launchpad-detail-toggle-creation-interrupted"),
  ).toHaveAttribute("aria-expanded", "true");
  await interrupted.getByTestId("miniapp-launchpad-detail-toggle-creation-interrupted").click();
  await expect(detail).toHaveCount(0);

  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  await expect(toggle).toBeFocused();
  expect(await grid.evaluate((el) => el.scrollTop)).toBe(gridScrollBefore);
  expect(await page.evaluate(() => window.scrollY)).toBe(windowScrollBefore);

  await switchMode(page, "stack");
  await page.getByTestId("miniapp-dock-demo.cutline").click();
  await expect(page.getByTestId("miniapp-stack-meta")).toContainText("Cutline");
  const stackLayout = page.getByTestId("miniapp-stack-layout");
  const stackScrollBefore = await stackLayout.evaluate((el) => el.scrollTop);
  await toggle.click();
  await expect(dialog).toBeVisible();
  await expect(page.getByTestId("miniapp-stack-meta")).toContainText("Cutline");
  await dialog.getByRole("button", { name: "关闭" }).click();
  await expect(dialog).toBeHidden();
  await expect(toggle).toBeFocused();
  await expect(page.getByTestId("miniapp-stack-meta")).toContainText("Cutline");
  expect(await stackLayout.evaluate((el) => el.scrollTop)).toBe(stackScrollBefore);
});

test("empty records lead back to the grid composer and keep the draft", async ({ page }) => {
  await configureFixture(page, () => {
    window.__WEBUI_FIXTURE_SETUP__ ??= [];
    window.__WEBUI_FIXTURE_SETUP__.push(() => {
      window.__fixture.setResponse("listMiniApps", { miniApps: [] });
      window.__fixture.setResponse("listMiniAppLaunchpad", { creations: [] });
      window.__fixture.setResponse("startMiniAppCreation", {
        id: "created-draft",
        pluginId: "created.draft",
        requirements: "草稿内容保留",
        status: "building",
        createdAt: 1_700_000_000_000,
      });
    });
  });
  await openAppsPage(page);
  await switchMode(page, "grid");
  const textarea = page.getByTestId("miniapp-launchpad-requirements");
  await textarea.fill("草稿内容保留");
  await switchMode(page, "stack");
  await page.getByTestId("miniapp-records-toggle").click();
  const dialog = page.getByTestId("miniapp-creation-records");
  await expect(dialog).toBeVisible();
  const empty = dialog.getByTestId("miniapp-records-empty");
  await expect(empty).not.toContainText("上方");
  await expect(empty.getByTestId("miniapp-records-create")).toBeVisible();
  await empty.getByTestId("miniapp-records-create").click();
  await expect(page.getByTestId("miniapp-apps-page")).toHaveAttribute("data-mode", "grid");
  await expect(dialog).toBeHidden();
  await expect(textarea).toHaveValue("草稿内容保留");
  await expect(textarea).toBeFocused();

  await page.getByTestId("miniapp-records-toggle").click();
  await expect(dialog).toBeVisible();
  await page.getByTestId("miniapp-records-create").click();
  await expect(dialog).toBeHidden();
  await expect(textarea).toBeFocused();
  await expect(textarea).toHaveValue("草稿内容保留");
});

test("short and narrow viewports keep the mode switch, app actions and dock reachable", async ({ page }) => {
  await configureFixture(page, () => {
    window.__WEBUI_FIXTURE_SETUP__ ??= [];
    window.__WEBUI_FIXTURE_SETUP__.push(() => {
      window.__fixture.setResponse("listMiniApps", {
        miniApps: [
          {
            pluginId: "demo.nodes",
            displayName: "节点画布",
            description: "在画布上连接文本、图片和视频工作流",
            source: "local",
            runtime: { kind: "process", status: "stopped" },
          },
          {
            pluginId: "demo.cutline",
            displayName: "Cutline",
            description: "剪辑视频，添加字幕、动效与调色",
            source: "official",
            runtime: { kind: "process", status: "running" },
          },
          {
            pluginId: "demo.disk",
            displayName: "磁盘透视",
            description: "查找大文件、重复文件和磁盘占用",
            runtime: { kind: "process", status: "stopped" },
          },
        ],
      });
      window.__fixture.setResponse("openMiniApp", {
        pluginId: "demo.nodes",
        viewUrl: window.location.origin + "/__miniapp-apps-stub",
      });
    });
  });
  await page.route("**/__miniapp-apps-stub*", (route) =>
    route.fulfill({ status: 200, contentType: "text/html", body: "<p>Apps page mini app</p>" }),
  );
  await openAppsPage(page);
  for (const viewport of [
    { width: 1280, height: 640 },
    { width: 1024, height: 560 },
    { width: 900, height: 480 },
    { width: 640, height: 520 },
  ]) {
    await page.setViewportSize(viewport);
    await expect(page.getByTestId("miniapp-mode-switch")).toBeInViewport({ ratio: 1 });
    await expect(page.getByTestId("miniapp-launchpad-open")).toBeInViewport({ ratio: 1 });
    await expect(page.getByTestId("miniapp-stack-open")).toBeInViewport({ ratio: 1 });
    await expect(page.getByTestId("miniapp-stack-dock")).toBeInViewport({ ratio: 1 });
    const layout = page.getByTestId("miniapp-stack-layout");
    await expect.poll(() => layout.evaluate((el) => el.scrollHeight - el.clientHeight)).toBeLessThanOrEqual(1);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1)).toBe(true);
  }
  await page.setViewportSize({ width: 640, height: 520 });
  const wrappedHeader = await page
    .locator(".webui-miniapp-apps-header")
    .evaluate((el) => el.getBoundingClientRect().height);
  expect(wrappedHeader).toBeGreaterThan(80);
  await switchMode(page, "grid");
  await expect(page.getByTestId("miniapp-grid-layout")).toBeVisible();
  await expect(page.getByTestId("miniapp-mode-switch")).toBeInViewport({ ratio: 1 });
  await switchMode(page, "stack");
  const [tab] = await Promise.all([
    page.waitForEvent("popup"),
    page.getByTestId("miniapp-stack-open").click(),
  ]);
  await expect(tab).toHaveURL(/\/miniapp\?.*plugin=demo\.nodes&session=A/);
  await tab.close();

  await page.setViewportSize({ width: 900, height: 320 });
  const layout = page.getByTestId("miniapp-stack-layout");
  await expect.poll(() => layout.evaluate((el) => el.scrollHeight - el.clientHeight)).toBeGreaterThan(0);
  await page.getByTestId("miniapp-stack-dock").scrollIntoViewIfNeeded();
  await expect(page.getByTestId("miniapp-stack-dock")).toBeInViewport({ ratio: 1 });
  await page.getByTestId("miniapp-stack-open").scrollIntoViewIfNeeded();
  await expect(page.getByTestId("miniapp-stack-open")).toBeInViewport({ ratio: 1 });
  await expect(page.getByTestId("miniapp-mode-switch")).toBeInViewport({ ratio: 1 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1)).toBe(true);
});

test("app status colours distinguish running, stopped and failed in both themes", async ({ page }) => {
  await configureFixture(page, () => {
    window.__WEBUI_FIXTURE_SETUP__ ??= [];
    window.__WEBUI_FIXTURE_SETUP__.push(() => {
      window.__fixture.setResponse("listMiniApps", {
        miniApps: [
          {
            pluginId: "demo.running",
            displayName: "运行应用",
            description: "正在运行",
            source: "local",
            runtime: { kind: "process", status: "running" },
          },
          {
            pluginId: "demo.stopped",
            displayName: "停止应用",
            description: "已经停止",
            source: "local",
            runtime: { kind: "process", status: "stopped" },
          },
          {
            pluginId: "demo.failed",
            displayName: "失败应用",
            description: "启动失败",
            source: "local",
            runtime: {
              kind: "process",
              status: "failed",
              errorCode: "RUNNER_START_FAILED",
            },
          },
        ],
      });
    });
  });
  await openAppsPage(page);
  await switchMode(page, "grid");
  const readColors = () =>
    page.evaluate(() => {
      const colorOf = (id) =>
        getComputedStyle(
          document.querySelector(
            `[data-testid="miniapp-app-status-${id}"] .webui-miniapp-status-dot`,
          ),
        ).backgroundColor;
      return {
        running: colorOf("demo.running"),
        stopped: colorOf("demo.stopped"),
        failed: colorOf("demo.failed"),
      };
    });
  const parseRgb = (value) =>
    value
      .match(/\d+/g)
      .slice(0, 3)
      .map(Number);
  const light = await readColors();
  expect(new Set([light.running, light.stopped, light.failed]).size).toBe(3);
  let [r, g, b] = parseRgb(light.stopped);
  expect(r).toBe(g);
  expect(g).toBe(b);
  await expect(page.getByTestId("miniapp-app-status-demo.running")).toContainText("运行中");
  await expect(page.getByTestId("miniapp-app-status-demo.stopped")).toContainText("已停止");
  await expect(page.getByTestId("miniapp-app-status-demo.failed")).toContainText("启动失败");

  await page.evaluate(() => {
    localStorage.setItem("webui-theme", "dark");
    document.documentElement.classList.remove("light");
    document.documentElement.classList.add("dark");
  });
  await expect
    .poll(async () => new Set([(await readColors()).stopped, light.stopped]).size)
    .toBe(2);
  const dark = await readColors();
  expect(new Set([dark.running, dark.stopped, dark.failed]).size).toBe(3);
  [r, g, b] = parseRgb(dark.stopped);
  expect(r).toBe(g);
  expect(g).toBe(b);

  await switchMode(page, "stack");
  await page.getByTestId("miniapp-dock-demo.stopped").click();
  await expect(page.getByTestId("miniapp-stack-meta")).toContainText("已停止");
  const stackStoppedColor = () =>
    page
      .getByTestId("miniapp-app-status-demo.stopped")
      .evaluate((el) => getComputedStyle(el.querySelector(".webui-miniapp-status-dot")).backgroundColor);
  await expect.poll(stackStoppedColor).toBe(dark.stopped);
  const stackStopped = await stackStoppedColor();
  expect(new Set([stackStopped, dark.running, dark.failed]).size).toBe(3);
  [r, g, b] = parseRgb(stackStopped);
  expect(r).toBe(g);
  expect(g).toBe(b);
});

test("dock follows arrow selection and wraps without moving the outer layout", async ({ page }) => {
  await configureFixture(page, () => {
    window.__WEBUI_FIXTURE_SETUP__ ??= [];
    window.__WEBUI_FIXTURE_SETUP__.push(() => {
      window.__fixture.setResponse("listMiniApps", {
        miniApps: Array.from({ length: 16 }, (_, index) => ({
          pluginId: `demo.many${index}`,
          displayName: `应用 ${index}`,
          description: `第 ${index} 个应用`,
          runtime: { kind: "process", status: index === 0 ? "running" : "stopped" },
        })),
      });
    });
  });
  await openAppsPage(page);
  await expect(page.locator('[data-testid^="miniapp-dock-"]')).toHaveCount(16);
  await page.getByTestId("miniapp-stack-stage").focus();
  const before = await page.evaluate(() => ({
    windowY: window.scrollY,
    layoutTop: document.querySelector('[data-testid="miniapp-stack-layout"]').scrollTop,
  }));
  const readDock = (pluginId) =>
    page.evaluate((id) => {
      const dock = document.querySelector('[data-testid="miniapp-stack-dock"]');
      const item = document.querySelector(`[data-miniapp-dock-id="${id}"]`);
      const dockRect = dock.getBoundingClientRect();
      const itemRect = item.getBoundingClientRect();
      return {
        visible: itemRect.left >= dockRect.left - 1 && itemRect.right <= dockRect.right + 1,
        pressed: item.getAttribute("aria-pressed") === "true",
        scrollLeft: dock.scrollLeft,
      };
    }, pluginId);

  await page.keyboard.press("ArrowLeft");
  await expect(page.getByTestId("miniapp-stack-meta").locator("h2")).toHaveText("应用 15");
  const wrappedLast = await readDock("demo.many15");
  expect(wrappedLast.visible).toBe(true);
  expect(wrappedLast.pressed).toBe(true);
  expect(wrappedLast.scrollLeft).toBeGreaterThan(0);

  await page.keyboard.press("ArrowRight");
  await expect(page.getByTestId("miniapp-stack-meta").locator("h2")).toHaveText("应用 0");
  const wrappedFirst = await readDock("demo.many0");
  expect(wrappedFirst.visible).toBe(true);
  expect(wrappedFirst.scrollLeft).toBe(0);

  for (let index = 1; index < 16; index += 1) {
    await page.keyboard.press("ArrowRight");
    await expect(page.getByTestId("miniapp-stack-meta").locator("h2")).toHaveText(`应用 ${index}`);
    const info = await readDock(`demo.many${index}`);
    expect(info.visible).toBe(true);
    expect(info.pressed).toBe(true);
  }
  await page.keyboard.press("ArrowRight");
  await expect(page.getByTestId("miniapp-stack-meta").locator("h2")).toHaveText("应用 0");
  const after = await page.evaluate(() => ({
    windowY: window.scrollY,
    layoutTop: document.querySelector('[data-testid="miniapp-stack-layout"]').scrollTop,
    noHorizontalOverflow: document.documentElement.scrollWidth <= window.innerWidth + 1,
  }));
  expect(after.windowY).toBe(before.windowY);
  expect(after.layoutTop).toBe(before.layoutTop);
  expect(after.noHorizontalOverflow).toBe(true);
});

test("the composer textarea disables native resize, grows to a cap, scrolls and shrinks when cleared", async ({ page }) => {
  await configureFixture(page, () => {
    window.__WEBUI_FIXTURE_SETUP__ ??= [];
    window.__WEBUI_FIXTURE_SETUP__.push(() => {
      window.__fixture.setResponse("listMiniApps", {
        miniApps: [
          {
            pluginId: "demo.nodes",
            displayName: "节点画布",
            description: "在画布上连接文本、图片和视频工作流",
            source: "local",
            runtime: { kind: "process", status: "stopped" },
          },
        ],
      });
      window.__fixture.setResponse("listMiniAppLaunchpad", { creations: [] });
    });
  });
  await openAppsPage(page);
  await switchMode(page, "grid");
  const textarea = page.getByTestId("miniapp-launchpad-requirements");
  await expect(textarea).toHaveCSS("resize", "none");
  await expect(textarea).toHaveCSS("overflow-y", "auto");
  const initial = await textarea.evaluate((el) => el.getBoundingClientRect().height);
  await textarea.fill(
    Array.from({ length: 40 }, (_, index) => `第 ${index + 1} 行：会议记录与待办事项`).join("\n"),
  );
  await expect.poll(() => textarea.evaluate((el) => el.scrollHeight - el.clientHeight)).toBeGreaterThan(0);
  const grown = await textarea.evaluate((el) => ({
    height: el.getBoundingClientRect().height,
    maxHeight: Number.parseFloat(getComputedStyle(el).maxHeight),
  }));
  expect(grown.height).toBeGreaterThan(initial + 10);
  expect(grown.height).toBeLessThanOrEqual(grown.maxHeight + 1);
  await expect(textarea).toHaveCSS("resize", "none");
  await textarea.evaluate((el) => {
    el.scrollTop = 0;
  });
  await textarea.hover();
  await page.mouse.wheel(0, 160);
  await expect.poll(() => textarea.evaluate((el) => el.scrollTop)).toBeGreaterThan(0);
  await expect(page.getByTestId("miniapp-launchpad-suggest-ideas")).toBeInViewport({ ratio: 1 });
  await expect(page.getByTestId("miniapp-launchpad-create")).toBeInViewport({ ratio: 1 });
  await expect(page.getByTestId("miniapp-launchpad-create")).toBeEnabled();
  await textarea.fill("");
  await expect.poll(() => textarea.evaluate((el) => el.getBoundingClientRect().height)).toBeLessThanOrEqual(initial + 1);
  await expect(page.getByTestId("miniapp-launchpad-create")).toBeDisabled();
});
