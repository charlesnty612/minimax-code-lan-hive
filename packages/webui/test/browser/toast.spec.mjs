// The shared toast on the built client (ADR 0030).
//
// What only a browser can show is the point of the decision: a failure that
// used to be written into the page is now drawn over the client, it is
// announced as an alert, and — the reason the whole contract exists — it takes
// no room from the page it interrupts.
//
// The contract itself is held by `webui-toast.test.tsx`. This spec pins the
// behaviour that only a rendered document can show.

import { expect } from "@playwright/test";

import { configureFixture, openApp, openLauncherTile, test } from "./harness.mjs";

test.beforeEach(async ({ page }) => {
  page.on("pageerror", (error) => console.error("BROWSER_PAGE_ERROR", error.stack ?? error.message));
  await configureFixture(page, () => {
    window.__fixture.setResponse("getMemorySettings", { enabled: true, proactive: false });
    // The quota read fails, so the settings page has something to report.
    window.__fixture.refuseOperation("getUsageQuota", "fixture_refused", "配额读取失败");
  });
  await openApp(page, "#session=A");
});

const settingsDialog = (page) => page.locator('[role="dialog"][aria-label="设置"]');
const toastHost = (page) => page.locator("[data-webui-toast-host]");
const toastCards = (page) => page.locator("[data-webui-toast-host] [data-webui-toast]");

async function openUsagePage(page) {
  await page.getByTestId("sidebar-user-menu-trigger").click();
  await page.getByTestId("user-menu-settings").click();
  await expect(settingsDialog(page)).toBeVisible();
  await page.locator('.webui-settings-nav [data-menu-key="usage"]').click();
}

/** Seed the workspace tree and open its files view, where reads can fail per file. */
async function openWorkspaceFiles(page, names) {
  await page.evaluate((fileNames) => {
    window.__fixture.setWorkspaceFileTree(
      fileNames.map((name) => ({
        path: name,
        name,
        type: "file",
        size: 12,
        modifiedAt: 1_700_000_000_000,
      })),
    );
  }, names);
  await page
    .getByTestId("workspace-panel-controls")
    .getByRole("button", { name: "浏览器" })
    .click();
  await expect(page.getByTestId("workspace-panel")).toBeVisible();
  await openLauncherTile(page, "files");
  const tree = page.getByRole("complementary", { name: "工作区文件树" });
  await expect(tree).toBeVisible();
  return tree;
}

/** Find a point inside a card currently visible in the stack's own scroll viewport. */
async function visibleToastPoint(page) {
  return page.evaluate(() => {
    const host = document.querySelector("[data-webui-toast-host]");
    const hostRect = host.getBoundingClientRect();
    const cards = [...host.querySelectorAll("[data-webui-toast]")];
    const atCenter = cards.find((candidate) => {
      const rect = candidate.getBoundingClientRect();
      return rect.top <= hostRect.top + hostRect.height / 2 && rect.bottom >= hostRect.top + hostRect.height / 2;
    });
    const card = atCenter ?? cards.find((candidate) => {
      const rect = candidate.getBoundingClientRect();
      return rect.bottom > hostRect.top && rect.top < hostRect.bottom;
    });
    const rect = card.getBoundingClientRect();
    const top = Math.max(rect.top, hostRect.top);
    const bottom = Math.min(rect.bottom, hostRect.bottom);
    return { x: rect.left + rect.width / 2, y: (top + bottom) / 2 };
  });
}

test("a failed read is drawn over the client, not written into the page", async ({ page }) => {
  await openUsagePage(page);

  const toast = page.locator("[data-webui-toast-host] [data-webui-toast]");
  await expect(toast).toBeVisible();

  // The notice interrupts: a failure the user does not hear is a failure that
  // happens again.
  await expect(toast).toHaveAttribute("role", "alert");

  // The page no longer carries the failure. The notice replaced the inline
  // error block, and the retry that used to sit inside it now sits in the
  // notice.
  await expect(page.locator(".webui-settings-content .webui-feedback--error")).toHaveCount(0);
  await expect(toast.getByRole("button", { name: "重试" })).toBeVisible();
});

test("the notice takes no room from the page it interrupts", async ({ page }) => {
  await openUsagePage(page);

  const host = page.locator("[data-webui-toast-host]");
  const toast = page.locator("[data-webui-toast-host] [data-webui-toast]");
  await expect(toast).toBeVisible();

  // The stack is drawn against the window, so it cannot push the content it
  // covers: it is fixed, and it lives outside the application root.
  await expect(host).toHaveCSS("position", "fixed");
  expect(await host.evaluate((element) => element.parentElement?.tagName ?? "")).toBe("BODY");

  // The column sits where it sat before the notice arrived, and it sits there
  // again once the notice is gone. A notice that had taken layout space would
  // have moved it.
  const column = page.locator(".webui-settings-content");
  const withNotice = await column.boundingBox();
  expect(withNotice).toBeTruthy();

  await toast.getByRole("button", { name: "关闭" }).click();
  await expect(toast).toHaveCount(0);

  const withoutNotice = await column.boundingBox();
  expect(withoutNotice?.y).toBe(withNotice?.y);
  expect(withoutNotice?.height).toBe(withNotice?.height);
});

test("the notice crosses the dialog it is drawn over", async ({ page }) => {
  await openUsagePage(page);

  const host = page.locator("[data-webui-toast-host]");
  const toast = page.locator("[data-webui-toast-host] [data-webui-toast]");
  await expect(toast).toBeVisible();

  // A modal makes the page behind it inert, and an inert subtree is gone from
  // the accessibility tree as well: the alert would be drawn and never heard.
  // The notice channel stays live across the modal.
  await expect(host).not.toHaveAttribute("inert", "");

  // The dialog that reported the failure is still the dialog the notice is
  // drawn over. Answering the notice must not close it.
  await expect(settingsDialog(page)).toBeVisible();
  await toast.getByRole("button", { name: "关闭" }).click();
  await expect(toast).toHaveCount(0);
  await expect(settingsDialog(page)).toBeVisible();
});

test("a short window scrolls to the last of four long notices and lets the gaps click through", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1800, height: 600 });
  const tree = await openWorkspaceFiles(page, ["file-1.txt", "file-2.txt", "file-3.txt", "file-4.txt"]);
  const host = toastHost(page);
  const cards = toastCards(page);
  const messages = [1, 2, 3, 4].map((index) =>
    `长通知 ${index}：${"一条很长的失败说明，用来占满矮窗里的提示区域。".repeat(5)}结束 ${index}`,
  );

  for (const [index, message] of messages.entries()) {
    await page.evaluate((text) => {
      window.__fixture.refuseOperation("readWorkspaceFile", "fixture_refused", text);
    }, message);
    await tree.getByRole("button", { name: new RegExp(`file-${index + 1}\\.txt`, "u") }).click();
    await expect(cards).toHaveCount(index + 1);
    await expect(cards.nth(index)).toContainText(`长通知 ${index + 1}`);
  }
  await expect(cards).toHaveCount(4);

  // The stack is bounded by the short viewport and holds all four cards in
  // its own scroll area instead of running off the bottom of the screen.
  const overflow = await host.evaluate((element) => ({
    scrollHeight: element.scrollHeight,
    clientHeight: element.clientHeight,
    scrollTop: element.scrollTop,
  }));
  expect(overflow.scrollHeight).toBeGreaterThan(overflow.clientHeight);
  expect(overflow.clientHeight).toBeLessThanOrEqual(568);
  expect(overflow.scrollTop).toBe(0);

  // A press in the gap between two cards reaches the page underneath: the
  // column itself is not a click target. Stop the event at document capture
  // after recording it, so the underlying surface is not mutated by the probe.
  const gap = await page.evaluate(() => {
    const hostElement = document.querySelector("[data-webui-toast-host]");
    const cards = [...hostElement.querySelectorAll("[data-webui-toast]")];
    const first = cards[0].getBoundingClientRect();
    const second = cards[1].getBoundingClientRect();
    return { x: first.left + first.width / 2, y: (first.bottom + second.top) / 2 };
  });
  expect(gap.y).toBeGreaterThan(16);
  await page.evaluate(() => {
    window.__webuiGapClick = null;
    document.addEventListener("click", (event) => {
      const target = event.target;
      window.__webuiGapClick = {
        insideHost: Boolean(target instanceof Element && target.closest("[data-webui-toast-host]")),
        tag: target instanceof Element ? target.tagName : String(target),
      };
      event.preventDefault();
      event.stopPropagation();
    }, { capture: true, once: true });
  });
  await page.mouse.click(gap.x, gap.y);
  const gapClick = await page.evaluate(() => window.__webuiGapClick);
  expect(gapClick?.insideHost).toBe(false);
  expect(gapClick?.tag).toBeTruthy();
  await expect(cards).toHaveCount(4);

  // Real wheel input over a visible card scrolls the stack; no scrollTop
  // assignment stands in for the gesture.
  for (let attempt = 0; attempt < 16; attempt += 1) {
    const position = await host.evaluate((element) => ({
      top: element.scrollTop,
      max: element.scrollHeight - element.clientHeight,
    }));
    if (position.top >= position.max - 1) break;
    const point = await visibleToastPoint(page);
    await page.mouse.move(point.x, point.y);
    await page.mouse.wheel(0, 240);
    await page.waitForTimeout(40);
  }
  const afterWheel = await host.evaluate((element) => ({
    scrollTop: element.scrollTop,
    maxScrollTop: element.scrollHeight - element.clientHeight,
  }));
  expect(afterWheel.scrollTop).toBeGreaterThan(0);
  expect(afterWheel.scrollTop).toBeGreaterThanOrEqual(afterWheel.maxScrollTop - 2);

  // The last notice is fully inside the window and keeps its full content
  // height, then closes from its own control.
  const last = cards.last();
  await expect(last).toContainText("结束 4");
  const lastBox = await last.boundingBox();
  const hostBox = await host.boundingBox();
  expect(lastBox).toBeTruthy();
  expect(hostBox).toBeTruthy();
  expect(lastBox.y).toBeGreaterThanOrEqual(hostBox.y - 1);
  expect(lastBox.y + lastBox.height).toBeLessThanOrEqual(hostBox.y + hostBox.height + 1);
  expect(
    await last.evaluate((element) => element.scrollHeight <= element.clientHeight + 1),
  ).toBe(true);
  await last.getByRole("button", { name: "关闭" }).click();
  await expect(cards).toHaveCount(3);
});

test("the same long failure repeated near its deadline refreshes in place with a full countdown", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1800, height: 600 });
  const tree = await openWorkspaceFiles(page, ["same-1.txt", "same-2.txt"]);
  const message = `重复的长失败通知：${"同一条失败说明。".repeat(12)}`;
  await page.evaluate((text) => {
    window.__fixture.refuseOperation("readWorkspaceFile", "fixture_refused", text);
  }, message);
  const cards = toastCards(page);

  await tree.getByRole("button", { name: /same-1\.txt/u }).click();
  await expect(cards).toHaveCount(1);
  await expect(cards.first()).toContainText("重复的长失败通知");
  const firstMessage = await cards.first().locator(".webui-toast-message").elementHandle();
  expect(firstMessage).toBeTruthy();

  // An error notice lives for six seconds. Repeat the same failure near the
  // end of that window: the stack stays one card, the words are re-announced
  // in place, and the countdown starts again.
  await page.waitForTimeout(5000);
  await tree.getByRole("button", { name: /same-2\.txt/u }).click();
  await expect(cards).toHaveCount(1);
  // The repeated saying replaces the message element through React; wait for
  // that render before holding the second element, so the comparison cannot
  // race the state update.
  await expect.poll(async () => {
    const current = await cards.first().locator(".webui-toast-message").elementHandle();
    if (!current) return false;
    const differs = await firstMessage.evaluate((node, other) => node !== other, current);
    await current.dispose();
    return differs;
  }).toBe(true);
  const secondMessage = await cards.first().locator(".webui-toast-message").elementHandle();
  expect(secondMessage).toBeTruthy();
  expect(await firstMessage.evaluate((node) => node.isConnected)).toBe(false);
  expect(await firstMessage.evaluate((node, other) => node !== other, secondMessage)).toBe(true);

  await page.waitForTimeout(2000);
  await expect(cards).toHaveCount(1);
});
