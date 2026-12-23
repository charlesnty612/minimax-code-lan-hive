import { expect } from "@playwright/test";
import { configureFixture, openApp, test } from "./harness.mjs";

/** Reveal a tile's action row like a pointer user, then wait until it is usable. */
async function revealActions(page, nodeId) {
  const item = page.locator(`[data-webui-space-item="${nodeId}"]`);
  const actions = item.locator(".webui-space-row-actions");
  await item.locator(".webui-space-name-button").hover();
  await expect(actions).toHaveCSS("opacity", "1");
  await expect(actions).toHaveCSS("pointer-events", "auto");
  return item;
}

test("资料空间 closes the mobile drawer and keeps actions inside waterfall tiles", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await configureFixture(page, () => {
    const files = Array.from({ length: 6 }, (_, index) => ({
      nodeId: "note-" + index, name: index + ".txt", path: "/" + index + ".txt",
      type: "file", mimeType: "text/plain", sizeBytes: 11, updatedAt: 1700000000100 - index,
      readonly: false, favorited: false,
    }));
    window.__fixture.setSpaceState({ folders: { "/": files } });
  });
  await openApp(page);
  await page.getByRole("button", { name: "展开导航栏" }).click();
  await page.locator('[data-webui-nav-item="资料空间"]').click();
  await expect(page.locator("[data-webui-rail-scrim]")).toBeHidden();
  await page.getByTestId("space-layout-grid").click();
  await page.getByTestId("space-layout-flow").click();
  // The waterfall tile keeps its name visible without a hover, including in
  // the narrow two-column layout, so similar thumbnails stay distinguishable.
  await expect(page.locator('[data-webui-space-item="note-4"] .webui-space-name-block')).toHaveCSS("opacity", "1");
  await expect(page.locator('[data-webui-space-open="note-4"] .webui-space-name')).toHaveText("4.txt");

  await page.setViewportSize({ width: 980, height: 780 });
  await revealActions(page, "note-4");
  await page.locator('[data-webui-space-rename="note-4"]').click();
  await expect(page.getByTestId("webui-space-name-dialog")).toBeVisible();
});

const NOTES = {
  nodeId: "file-notes",
  path: "/notes.txt",
  name: "notes.txt",
  type: "file",
  sizeBytes: 11,
  mimeType: "text/plain",
  updatedAt: 1_700_000_000_100,
  readonly: false,
  favorited: false,
};

const FOLDER = {
  nodeId: "folder-docs",
  path: "/Docs/",
  name: "Docs",
  type: "folder",
  updatedAt: 1_700_000_000_200,
  readonly: false,
  favorited: false,
};

const REPORT = {
  nodeId: "file-report",
  path: "/Docs/report.txt",
  name: "report.txt",
  type: "file",
  sizeBytes: 5,
  mimeType: "text/plain",
  updatedAt: 1_700_000_000_300,
  readonly: false,
  favorited: false,
};

const QUOTA = {
  usedBytes: 1000,
  quotaBytes: 2000,
  availableBytes: 1000,
  maxFileBytes: 20 * 1024 * 1024,
};

async function openSpace(page) {
  await openApp(page, "#session=A");
  await page.locator('[data-webui-nav-item="资料空间"]').click();
  await expect(page.getByTestId("space-page")).toBeVisible();
  await expect(page.locator('[data-webui-space-list]')).toBeVisible();
}

test("瀑布流全部 shows nested files in compact tiles while grid preserves folders", async ({ page }) => {
  await page.setViewportSize({ width: 1524, height: 644 });
  await configureFixture(page, () => {
    const folder = { type: "folder", updatedAt: 100, readonly: false, favorited: false };
    window.__fixture.setSpaceState({
      folders: {
        "/": [{ ...folder, nodeId: "a", path: "/A/", name: "A" }],
        "/A/": [{ ...folder, nodeId: "b", path: "/A/B/", name: "B" }],
        "/A/B/": Array.from({ length: 12 }, (_, i) => ({
          ...folder, type: "file", nodeId: "nested-" + i, name: i + ".txt",
          path: "/A/B/" + i + ".txt", mimeType: "text/plain", sizeBytes: 12,
        })),
      },
    });
  });
  await openSpace(page);
  await expect(page.locator("[data-webui-space-item]")).toHaveCount(12);
  await expect(page.locator('[data-webui-space-open="nested-0"]')).toBeVisible();
  const heights = () => page.locator(".webui-space-cover").evaluateAll(nodes =>
    nodes.map(node => Math.round(node.getBoundingClientRect().height)));
  const initial = await heights();
  expect(new Set(initial).size).toBeGreaterThan(5);
  const tops = await page.locator(".webui-space-slot").evaluateAll(nodes => nodes.map(n => n.getBoundingClientRect().top));
  expect(tops.filter(top => top === tops[0])).toHaveLength(5);
  expect(new Set(tops.slice(5, 10)).size).toBeGreaterThan(2);
  await page.getByTestId("space-layout-grid").click();
  await expect(page.locator("[data-webui-space-item]")).toHaveCount(1);
  await expect(page.locator('[data-webui-space-open="a"]')).toBeVisible();
  await page.getByTestId("space-layout-flow").click();
  await expect.poll(heights).toEqual(initial);
});

test("资料空间 lists files and folders, previews, navigates and writes", async ({ page }) => {
  await configureFixture(page, () => {
    window.__fixture.setSpaceState({
      folders: {
        "/": [
          {
            nodeId: "folder-docs",
            path: "/Docs/",
            name: "Docs",
            type: "folder",
            updatedAt: 1_700_000_000_200,
            readonly: false,
            favorited: false,
          },
          {
            nodeId: "file-notes",
            path: "/notes.txt",
            name: "notes.txt",
            type: "file",
            sizeBytes: 11,
            mimeType: "text/plain",
            updatedAt: 1_700_000_000_100,
            readonly: false,
            favorited: false,
          },
          {
            nodeId: "file-image",
            path: "/photo.png",
            name: "photo.png",
            type: "file",
            sizeBytes: 4,
            mimeType: "image/png",
            updatedAt: 1_700_000_000_050,
            readonly: false,
            favorited: false,
          },
        ],
        "/Docs/": [
          {
            nodeId: "file-report",
            path: "/Docs/report.txt",
            name: "report.txt",
            type: "file",
            sizeBytes: 5,
            mimeType: "text/plain",
            updatedAt: 1_700_000_000_300,
            readonly: false,
            favorited: false,
          },
        ],
      },
      quota: {
        usedBytes: 1000,
        quotaBytes: 2000,
        availableBytes: 1000,
        maxFileBytes: 20 * 1024 * 1024,
      },
      contents: {
        "file-notes": "hello space",
        "file-report": "report",
        "file-image": [137, 80, 78, 71],
      },
    });
  });

  await openSpace(page);
  await expect(page.locator('[data-webui-space-quota]')).toContainText("1000 B / 2.0 KB");
  await expect(page.locator('[data-webui-space-item="folder-docs"]')).toHaveCount(0);
  await expect(page.locator('[data-webui-space-item="file-report"]')).toBeVisible();
  await expect(page.locator('[data-webui-space-item="file-notes"]')).toBeVisible();
  await expect(page.locator('[data-webui-space-item="file-image"]')).toBeVisible();

  const flow = page.getByTestId("space-layout-flow");
  const grid = page.getByTestId("space-layout-grid");
  const tile = page.locator('[data-webui-space-open="file-image"]');
  await expect(flow).toHaveAttribute("aria-pressed", "true");
  await expect(flow).toHaveText("瀑布流");
  await expect(tile.locator("..")).toHaveCSS("clip-path", "none");
  await page.locator('[data-webui-space-category="image"]').click();
  await expect(page.locator("[data-webui-space-item]")).toHaveCount(1);
  await grid.click();
  await expect(grid).toHaveAttribute("aria-pressed", "true");
  await expect(tile.locator("..")).toHaveCSS("clip-path", "none");
  await expect(page.locator("[data-webui-space-item]")).toHaveCount(1);
  await page.locator('[data-webui-space-category="all"]').click();
  await expect(page.locator("[data-webui-space-item]")).toHaveCount(3);
  await flow.click();
  // 瀑布流常显文件名：尚未悬停、也未聚焦就能读到当前瓦片的名称。
  await expect(tile.locator(".webui-space-name-block")).toHaveCSS("opacity", "1");
  await expect(tile.locator(".webui-space-name")).toHaveText("photo.png");
  await tile.focus();
  await expect(tile.locator("..").locator('[data-webui-space-favorite]').locator("..")).toHaveCSS("opacity", "1");
  await expect(tile.locator("..").locator(".webui-space-row-actions")).toHaveCSS("pointer-events", "auto");

  const downloadHref = await page
    .locator('[data-webui-space-download="file-notes"]')
    .getAttribute("href");
  expect(downloadHref).toContain("/space-content");
  expect(downloadHref).toContain("nodeId=file-notes");
  expect(downloadHref).toContain("download=notes.txt");
  expect(downloadHref).toContain("token=synthetic-token");

  // Preview reads the bounded text range through the content route.
  await page.locator('[data-webui-space-open="file-notes"]').click();
  const previewDialog = page.locator('[data-testid="webui-space-preview-dialog"]');
  await expect(previewDialog).toBeVisible();
  await expect(previewDialog.locator('[data-webui-space-preview-text]')).toHaveText("hello space");
  await previewDialog.getByRole("button", { name: "关闭文件预览" }).click();
  await expect(previewDialog).toHaveCount(0);

  // Image preview exists as an authenticated content URL.
  await page.locator('[data-webui-space-open="file-image"]').click();
  await expect(page.locator('[data-webui-space-preview-image]')).toBeVisible();
  await page
    .locator('[data-testid="webui-space-preview-dialog"]')
    .getByRole("button", { name: "关闭文件预览" })
    .click();

  // Folder navigation and breadcrumb back to root.
  await page.locator('[data-webui-space-category="folder"]').click();
  await page.locator('[data-webui-space-open="folder-docs"]').click();
  await expect(page.locator('[data-webui-space-crumb="/Docs/"]')).toHaveAttribute("aria-current", "page");
  await expect(page.locator('[data-webui-space-item="file-report"]')).toBeVisible();
  await expect(page.locator('[data-webui-space-item="file-notes"]')).toHaveCount(0);
  await page.locator('[data-webui-space-crumb="/"]').click();
  await expect(page.locator('[data-webui-space-item="file-notes"]')).toBeVisible();

  // Favorite and the favorites view.
  await revealActions(page, "file-notes");
  await page.locator('[data-webui-space-favorite="file-notes"]').click();
  await expect(page.locator('[data-webui-space-favorite="file-notes"]')).toHaveAttribute("aria-pressed", "true");
  await expect.poll(() => page.evaluate(() => window.__fixture.requests.filter((request) => request.operation === "space" && request.body?.action === "favorite").at(-1)?.body)).toEqual({
    action: "favorite",
    nodeId: "file-notes",
    favorited: true,
  });
  await page.locator('[data-webui-space-favorites-filter]').click();
  await expect(page.locator('[data-webui-space-mode="favorites"]')).toBeVisible();
  await expect(page.locator('[data-webui-space-item="file-notes"]')).toBeVisible();
  await expect(page.locator('[data-webui-space-item="file-image"]')).toHaveCount(0);
  await page.locator('[data-webui-space-favorites-filter]').click();
  await expect(page.locator('[data-webui-space-item="file-image"]')).toBeVisible();

  // New folder writes through the space operation.
  await page.locator('[data-webui-space-new-folder]').click();
  const nameDialog = page.getByTestId("webui-space-name-dialog");
  await expect(nameDialog).toBeVisible();
  await nameDialog.locator('[data-webui-space-name-input]').fill("New");
  await nameDialog.locator('[data-webui-space-name-submit]').click();
  await expect(nameDialog).toHaveCount(0);
  await expect(page.getByText("New", { exact: true })).toBeVisible();
  await expect.poll(() => page.evaluate(() => window.__fixture.requests.filter((request) => request.operation === "space" && request.body?.action === "mkdir").at(-1)?.body)).toEqual({
    action: "mkdir",
    spacePath: "/New",
  });

  await page.locator('[data-webui-space-category="all"]').click();
  // Rename writes and updates the list.
  await revealActions(page, "file-notes");
  await page.locator('[data-webui-space-rename="file-notes"]').click();
  const renameDialog = page.getByTestId("webui-space-name-dialog");
  await renameDialog.locator('[data-webui-space-name-input]').fill("renamed.txt");
  await renameDialog.locator('[data-webui-space-name-submit]').click();
  await expect(renameDialog).toHaveCount(0);
  await expect(page.locator('[data-webui-space-item="file-notes"]')).toContainText("renamed.txt");
  await expect.poll(() => page.evaluate(() => window.__fixture.requests.filter((request) => request.operation === "space" && request.body?.action === "rename").at(-1)?.body)).toEqual({
    action: "rename",
    nodeId: "file-notes",
    newName: "renamed.txt",
  });

  // Delete preview then confirmation; the row disappears after confirmation.
  await revealActions(page, "file-notes");
  await page.locator('[data-webui-space-delete="file-notes"]').click();
  const deleteDialog = page.getByTestId("webui-space-delete-dialog");
  await expect(deleteDialog).toBeVisible();
  await expect(deleteDialog.locator('[data-webui-space-delete-impact]')).toContainText("将删除 1 个文件");
  await deleteDialog.locator('[data-webui-space-delete-confirm]').click();
  await expect(deleteDialog).toHaveCount(0);
  await expect(page.locator('[data-webui-space-item="file-notes"]')).toHaveCount(0);
  await expect(page.locator("[data-webui-toast-host] [data-webui-toast]")).toContainText("已删除。");
  await expect.poll(() => page.evaluate(() => {
    const body = window.__fixture.requests.filter((request) => request.operation === "space" && request.body?.action === "deleteConfirm").at(-1)?.body;
    return {
      action: body?.action,
      nodeId: body?.nodeId,
      hasToken: typeof body?.confirmToken === "string" && body.confirmToken.length > 0,
    };
  })).toEqual({ action: "deleteConfirm", nodeId: "file-notes", hasToken: true });

  // Search.
  const search = page.locator('[data-webui-space-search-input]');
  await search.fill("report");
  await search.press("Enter");
  await expect(page.locator('[data-webui-space-mode="search"]')).toBeVisible();
  await expect(page.locator('[data-webui-space-item="file-report"]')).toBeVisible();
  await expect(page.locator('[data-webui-space-item="file-image"]')).toHaveCount(0);
  await page.locator('[data-webui-space-search-clear]').click();
  await expect(page.locator('[data-webui-space-item="file-image"]')).toBeVisible();
});

test("资料空间 uploads through the visible entry, handles conflicts and previews the upload", async ({ page }) => {
  await configureFixture(page, () => {
    window.__fixture.setSpaceState({
      folders: {
        "/": [
          {
            nodeId: "file-existing",
            path: "/report.txt",
            name: "report.txt",
            type: "file",
            sizeBytes: 4,
            mimeType: "text/plain",
            updatedAt: 1_700_000_000_500,
            readonly: false,
            favorited: false,
          },
        ],
      },
      contents: { "file-existing": "seed" },
    });
  });

  await openSpace(page);
  const input = page.locator('[data-webui-space-upload-input]');

  // A new file uploads and appears in the list.
  await input.setInputFiles({
    name: "fresh.txt",
    mimeType: "text/plain",
    buffer: Buffer.from("fresh content"),
  });
  await expect(page.locator('[data-webui-space-uploads]')).toBeVisible();
  await expect(page.locator('[data-webui-space-upload-status="done"]')).toHaveText("已上传");
  const fresh = page.locator('[data-webui-space-item]', { hasText: "fresh.txt" });
  await expect(fresh).toBeVisible();

  // The uploaded bytes are previewable through the same content route.
  await fresh.locator('[data-webui-space-open]').click();
  const preview = page.locator('[data-testid="webui-space-preview-dialog"]');
  await expect(preview.locator('[data-webui-space-preview-text]')).toHaveText("fresh content");
  await preview.getByRole("button", { name: "关闭文件预览" }).click();

  // A same-name upload reports the conflict and offers "keep both".
  await input.setInputFiles({
    name: "report.txt",
    mimeType: "text/plain",
    buffer: Buffer.from("conflict content"),
  });
  await expect(page.locator('[data-webui-space-upload-row]').last()).toContainText("同名文件或文件夹已存在");
  await page.locator('[data-webui-space-upload-rename]').click();
  await expect(page.locator('[data-webui-space-upload-row]').last().locator('[data-webui-space-upload-status]')).toHaveText("已上传");
  await expect(page.locator('[data-webui-space-item]', { hasText: "report (1).txt" })).toBeVisible();

  // Empty files are rejected before any request; the panel explains why.
  await input.setInputFiles({ name: "empty.txt", mimeType: "text/plain", buffer: Buffer.from("") });
  await expect(page.locator('[data-webui-space-upload-row]').last()).toContainText("文件为空，无法上传");
});

test("资料空间 explains sign-in and permission errors and retries", async ({ page }) => {
  await configureFixture(page, () => {
    window.__fixture.setSpaceState({
      folders: {
        "/": [
          {
            nodeId: "file-notes",
            path: "/notes.txt",
            name: "notes.txt",
            type: "file",
            sizeBytes: 11,
            mimeType: "text/plain",
            updatedAt: 1_700_000_000_100,
            readonly: false,
            favorited: false,
          },
        ],
      },
      contents: { "file-notes": "hello" },
    });
    window.__fixture.refuseOperation("space", "UNAUTHORIZED", "Not signed in to MiniMax Code.");
  });

  await openSpace(page);
  const error = page.locator('[data-webui-space-error="UNAUTHORIZED"]');
  await expect(error).toBeVisible();
  await expect(error).toContainText("未登录 MiniMax Code，请先登录后重试。");

  await page.evaluate(() => {
    window.__fixture.allowOperation("space");
    window.__fixture.refuseOperation("space", "FORBIDDEN", "Forbidden");
  });
  await page.locator('[data-webui-space-retry]').click();
  await expect(page.locator('[data-webui-space-item="file-notes"]')).toHaveCount(0);

  // The initial retry was refused as FORBIDDEN; allow the read and retry again.
  await expect(page.locator('[data-webui-space-error="FORBIDDEN"]')).toBeVisible();
  await expect(page.locator('[data-webui-space-error="FORBIDDEN"]')).toContainText("当前账号没有权限执行这个操作。");
  await page.evaluate(() => window.__fixture.allowOperation("space"));
  await page.locator('[data-webui-space-retry]').click();
  await expect(page.locator('[data-webui-space-item="file-notes"]')).toBeVisible();

  // A write denied by the host stays next to the form.
  await page.evaluate(() => window.__fixture.refuseOperation("space", "FORBIDDEN", "Forbidden"));
  await page.locator('[data-webui-space-new-folder]').click();
  const dialog = page.getByTestId("webui-space-name-dialog");
  await dialog.locator('[data-webui-space-name-input]').fill("Denied");
  await dialog.locator('[data-webui-space-name-submit]').click();
  await expect(dialog).toContainText("当前账号没有权限执行这个操作。");
  await dialog.locator('[data-webui-space-name-cancel]').click();
});

for (const theme of ["light", "dark"]) {
  test(`瀑布流在${theme === "dark" ? "深色" : "浅色"}主题的明暗缩略图上常显文件名与操作`, async ({ page }) => {
    await page.addInitScript((value) => window.localStorage.setItem("webui-theme", value), theme);
    await page.route("**/space-content**", (route) => {
      const url = new URL(route.request().url());
      const fill = url.searchParams.get("nodeId") === "file-bright" ? "#ffffff" : "#000000";
      return route.fulfill({
        status: 200,
        contentType: "image/svg+xml",
        headers: { "x-content-type-options": "nosniff" },
        body: `<svg xmlns="http://www.w3.org/2000/svg" width="320" height="200"><rect width="320" height="200" fill="${fill}"/></svg>`,
      });
    });
    await configureFixture(page, () => {
      const updatedAt = 1_700_000_000_000;
      const files = [
        {
          nodeId: "file-bright",
          path: "/bright.svg",
          name: "明亮预览.svg",
          type: "file",
          mimeType: "image/svg+xml",
          sizeBytes: 120,
          updatedAt: updatedAt + 20,
          readonly: false,
          favorited: false,
        },
        {
          nodeId: "file-dark",
          path: "/dark.svg",
          name: "深色预览.svg",
          type: "file",
          mimeType: "image/svg+xml",
          sizeBytes: 120,
          updatedAt: updatedAt + 10,
          readonly: false,
          favorited: false,
        },
      ];
      window.__fixture.setSpaceState({
        folders: { "/": files },
        contents: {
          "file-bright": '<svg xmlns="http://www.w3.org/2000/svg" width="320" height="200"><rect width="320" height="200" fill="#ffffff"/></svg>',
          "file-dark": '<svg xmlns="http://www.w3.org/2000/svg" width="320" height="200"><rect width="320" height="200" fill="#000000"/></svg>',
        },
      });
    });
    await openApp(page);
    await expect.poll(() => page.evaluate(() => document.documentElement.classList.contains("dark"))).toBe(theme === "dark");
    await page.locator('[data-webui-nav-item="资料空间"]').click();
    await expect(page.getByTestId("space-page")).toBeVisible();
    await expect(page.locator("[data-webui-space-item]")).toHaveCount(2);
    await expect(page.getByTestId("space-layout-flow")).toHaveAttribute("aria-pressed", "true");

    for (const [nodeId, name] of [["file-bright", "明亮预览.svg"], ["file-dark", "深色预览.svg"]]) {
      const item = page.locator(`[data-webui-space-item="${nodeId}"]`);
      const cover = item.locator(".webui-space-cover img");
      await expect(cover).toBeVisible();
      await expect.poll(() => cover.evaluate((image) => image.complete && image.naturalWidth > 0)).toBe(true);
      const view = await item.locator(".webui-space-name-block").evaluate((block, expectedName) => {
        const style = getComputedStyle(block);
        const name = block.querySelector(".webui-space-name");
        const blockRect = block.getBoundingClientRect();
        const tileRect = block.closest(".webui-space-tile").getBoundingClientRect();
        const nameRect = name.getBoundingClientRect();
        return {
          nameText: name.textContent,
          opacity: style.opacity,
          color: style.color,
          backgroundImage: style.backgroundImage,
          textShadow: style.textShadow,
          nameColor: getComputedStyle(name).color,
          insideTile:
            blockRect.left >= tileRect.left - 1 &&
            blockRect.right <= tileRect.right + 1 &&
            blockRect.top >= tileRect.top - 1 &&
            blockRect.bottom <= tileRect.bottom + 1,
          nameInsideBlock: nameRect.top >= blockRect.top - 1 && nameRect.bottom <= blockRect.bottom + 1,
        };
      }, name);
      expect(view).toMatchObject({
        nameText: name,
        opacity: "1",
        color: "rgb(255, 255, 255)",
        nameColor: "rgb(255, 255, 255)",
        insideTile: true,
        nameInsideBlock: true,
      });
      expect(view.backgroundImage).toContain("linear-gradient");
      expect(view.textShadow).not.toBe("none");
    }

    // The action row is the tile's menu; on a hover-capable pointer it
    // reveals on focus and opens the rename dialog in either theme.
    const firstItem = page.locator('[data-webui-space-item="file-bright"]');
    const actions = firstItem.locator(".webui-space-row-actions");
    await expect(actions).toHaveCSS("opacity", "0");
    await page.locator('[data-webui-space-open="file-bright"]').focus();
    await expect(actions).toHaveCSS("opacity", "1");
    await expect(actions).toHaveCSS("pointer-events", "auto");
    await expect(actions).not.toHaveCSS("background-color", "rgba(0, 0, 0, 0)");
    await page.locator('[data-webui-space-rename="file-bright"]').click();
    const dialog = page.getByTestId("webui-space-name-dialog");
    await expect(dialog).toBeVisible();
    await dialog.locator('[data-webui-space-name-cancel="true"]').click();
    await expect(dialog).toHaveCount(0);
  });
}

test.describe("touch interaction", () => {
  test.use({ hasTouch: true, isMobile: true, viewport: { width: 390, height: 844 } });

  test("瀑布流在触摸设备上常显文件名与操作并能打开", async ({ page }) => {
    await configureFixture(page, () => {
      const files = [
        {
          nodeId: "touch-a",
          path: "/touch-a.txt",
          name: "touch-a.txt",
          type: "file",
          mimeType: "text/plain",
          sizeBytes: 5,
          updatedAt: 1_700_000_000_200,
          readonly: false,
          favorited: false,
        },
        {
          nodeId: "touch-b",
          path: "/touch-b.txt",
          name: "touch-b.txt",
          type: "file",
          mimeType: "text/plain",
          sizeBytes: 5,
          updatedAt: 1_700_000_000_100,
          readonly: false,
          favorited: false,
        },
      ];
      window.__fixture.setSpaceState({
        folders: { "/": files },
        contents: { "touch-a": "alpha", "touch-b": "beta" },
      });
    });
    await openApp(page);
    await page.getByRole("button", { name: "展开导航栏" }).tap();
    await page.locator('[data-webui-nav-item="资料空间"]').tap();
    await expect(page.locator("[data-webui-rail-scrim]")).toBeHidden();
    await expect(page.getByTestId("space-page")).toBeVisible();
    const media = await page.evaluate(() => ({
      hover: matchMedia("(hover: hover)").matches,
      fine: matchMedia("(pointer: fine)").matches,
    }));
    expect(media).toEqual({ hover: false, fine: false });

    const item = page.locator('[data-webui-space-item="touch-a"]');
    const actions = item.locator(".webui-space-row-actions");
    await expect(item.locator(".webui-space-name-block")).toHaveCSS("opacity", "1");
    await expect(item.locator(".webui-space-name")).toHaveText("touch-a.txt");
    await expect(actions).toHaveCSS("opacity", "1");
    await expect(actions).toHaveCSS("pointer-events", "auto");

    await item.locator('[data-webui-space-favorite="touch-a"]').tap();
    await expect(item.locator('[data-webui-space-favorite="touch-a"]')).toHaveAttribute("aria-pressed", "true");
    await item.locator('[data-webui-space-rename="touch-a"]').tap();
    const dialog = page.getByTestId("webui-space-name-dialog");
    await expect(dialog).toBeVisible();
    await dialog.locator('[data-webui-space-name-cancel="true"]').tap();
    await expect(dialog).toHaveCount(0);

    await item.locator('[data-webui-space-open="touch-a"]').tap();
    const preview = page.getByTestId("webui-space-preview-dialog");
    await expect(preview).toBeVisible();
    await expect(preview.locator('[data-webui-space-preview-text]')).toHaveText("alpha");
    await preview.getByRole("button", { name: "关闭文件预览" }).tap();
    await expect(preview).toHaveCount(0);
  });
});

test("瀑布流在键盘聚焦时显示操作栏并可用", async ({ page }) => {
  await configureFixture(page, () => {
    const files = [
      {
        nodeId: "key-a",
        path: "/key-a.txt",
        name: "key-a.txt",
        type: "file",
        mimeType: "text/plain",
        sizeBytes: 5,
        updatedAt: 1_700_000_000_200,
        readonly: false,
        favorited: false,
      },
      {
        nodeId: "key-b",
        path: "/key-b.txt",
        name: "key-b.txt",
        type: "file",
        mimeType: "text/plain",
        sizeBytes: 5,
        updatedAt: 1_700_000_000_100,
        readonly: false,
        favorited: false,
      },
    ];
    window.__fixture.setSpaceState({
      folders: { "/": files },
      contents: { "key-a": "alpha", "key-b": "beta" },
    });
  });
  await openApp(page);
  await page.locator('[data-webui-nav-item="资料空间"]').click();
  await expect(page.getByTestId("space-page")).toBeVisible();
  await expect(page.getByTestId("space-layout-flow")).toHaveAttribute("aria-pressed", "true");

  const item = page.locator('[data-webui-space-item="key-a"]');
  const actions = item.locator(".webui-space-row-actions");
  await expect(item.locator(".webui-space-name-block")).toHaveCSS("opacity", "1");
  await expect(actions).toHaveCSS("opacity", "0");
  await item.locator('[data-webui-space-open="key-a"]').focus();
  await expect(actions).toHaveCSS("opacity", "1");
  await expect(actions).toHaveCSS("pointer-events", "auto");

  await page.keyboard.press("Tab");
  await expect.poll(() => page.evaluate(() => document.activeElement?.getAttribute("data-webui-space-favorite"))).toBe("key-a");
  for (let attempt = 0; attempt < 4; attempt += 1) {
    if (await page.evaluate(() => document.activeElement?.getAttribute("data-webui-space-rename") === "key-a")) break;
    await page.keyboard.press("Tab");
  }
  expect(await page.evaluate(() => document.activeElement?.getAttribute("data-webui-space-rename"))).toBe("key-a");
  await page.keyboard.press("Enter");
  const dialog = page.getByTestId("webui-space-name-dialog");
  await expect(dialog).toBeVisible();
  await dialog.locator('[data-webui-space-name-cancel="true"]').click();
  await expect(dialog).toHaveCount(0);
});

test("瀑布流隐藏操作不可被同坐标快速点击误触，悬停可见后可正常操作", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.route("**/space-content**", (route) => {
    const url = new URL(route.request().url());
    const fill = url.searchParams.get("nodeId") === "hidden-a" ? "#91a4b6" : "#c7d3df";
    return route.fulfill({
      status: 200,
      contentType: "image/svg+xml",
      headers: { "x-content-type-options": "nosniff" },
      body: `<svg xmlns="http://www.w3.org/2000/svg" width="320" height="200"><rect width="320" height="200" fill="${fill}"/></svg>`,
    });
  });
  await configureFixture(page, () => {
    const files = [
      {
        nodeId: "hidden-a",
        path: "/a.svg",
        name: "相似照片-a.svg",
        type: "file",
        mimeType: "image/svg+xml",
        sizeBytes: 120,
        updatedAt: 1_700_000_000_000,
        readonly: false,
        favorited: false,
      },
      {
        nodeId: "hidden-b",
        path: "/b.svg",
        name: "相似照片-b.svg",
        type: "file",
        mimeType: "image/svg+xml",
        sizeBytes: 120,
        updatedAt: 1_700_000_000_100,
        readonly: false,
        favorited: false,
      },
    ];
    window.__fixture.setSpaceState({
      folders: { "/": files },
      contents: {
        "hidden-a": '<svg xmlns="http://www.w3.org/2000/svg" width="320" height="200"><rect width="320" height="200" fill="#91a4b6"/></svg>',
        "hidden-b": '<svg xmlns="http://www.w3.org/2000/svg" width="320" height="200"><rect width="320" height="200" fill="#c7d3df"/></svg>',
      },
    });
  });
  await openSpace(page);
  await expect(page.locator("[data-webui-space-item]")).toHaveCount(2);
  await expect(page.locator(".webui-space-cover img")).toHaveCount(2);
  await expect.poll(() => page.locator(".webui-space-cover img").evaluateAll((images) =>
    images.every((image) => image.complete && image.naturalWidth > 0),
  )).toBe(true);

  const actionSelectors = [
    "[data-webui-space-favorite]",
    "[data-webui-space-download]",
    "[data-webui-space-rename]",
    "[data-webui-space-delete]",
  ];
  for (const nodeId of ["hidden-a", "hidden-b"]) {
    const item = page.locator(`[data-webui-space-item="${nodeId}"]`);
    const actions = item.locator(".webui-space-row-actions");
    await page.evaluate(() => {
      if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
    });
    await page.mouse.move(0, 0);
    await expect(actions).toHaveCSS("opacity", "0");

    for (const selector of actionSelectors) {
      const box = await item.locator(selector).evaluate((element) => {
        const rect = element.getBoundingClientRect();
        return { x: rect.x, y: rect.y, width: rect.width, height: rect.height };
      });
      expect(box.width).toBeGreaterThan(0);
      expect(box.height).toBeGreaterThan(0);
      const x = box.x + box.width / 2;
      const y = box.y + box.height / 2;
      const hiddenHit = await page.evaluate(({ x, y }) => {
        const target = document.elementFromPoint(x, y);
        const item = target?.closest("[data-webui-space-item]");
        const row = item?.querySelector(".webui-space-row-actions");
        return {
          inActions: Boolean(target?.closest(".webui-space-row-actions")),
          tag: target?.tagName ?? null,
          rowOpacity: row ? getComputedStyle(row).opacity : null,
          rowPointerEvents: row ? getComputedStyle(row).pointerEvents : null,
        };
      }, { x, y });
      expect(hiddenHit.inActions).toBe(false);
      expect(hiddenHit.rowPointerEvents).toBe("none");

      await page.evaluate(() => {
        window.__spaceHiddenProbe = { pointerDown: null, click: null };
        const capture = (type) => (event) => {
          const target = event.target instanceof Element ? event.target : null;
          const action = target?.closest(
            "[data-webui-space-favorite], [data-webui-space-download], [data-webui-space-rename], [data-webui-space-delete]",
          );
          const item = target?.closest("[data-webui-space-item]");
          const row = item?.querySelector(".webui-space-row-actions");
          window.__spaceHiddenProbe[type] = {
            inActions: Boolean(target?.closest(".webui-space-row-actions")),
            action: action
              ? action
                  .getAttributeNames()
                  .find((name) => name.startsWith("data-webui-space-"))
              : null,
            rowOpacity: row ? getComputedStyle(row).opacity : null,
            rowPointerEvents: row ? getComputedStyle(row).pointerEvents : null,
          };
        };
        document.addEventListener("pointerdown", capture("pointerDown"), { capture: true, once: true });
        document.addEventListener("click", capture("click"), { capture: true, once: true });
      });

      // Same-coordinate fast click: the pointer moves in and clicks before the
      // row's reveal transition has finished, so the hit must stay on the tile.
      await page.mouse.click(x, y);
      const probe = await page.evaluate(() => window.__spaceHiddenProbe);
      expect(probe.pointerDown).toBeTruthy();
      expect(probe.click).toBeTruthy();
      expect(probe.pointerDown.inActions).toBe(false);
      expect(probe.click.inActions).toBe(false);
      expect(probe.pointerDown.rowPointerEvents).toBe("none");
      expect(Number.parseFloat(probe.pointerDown.rowOpacity)).toBeLessThan(1);

      await expect(page.getByTestId("webui-space-name-dialog")).toHaveCount(0);
      await expect(page.getByTestId("webui-space-delete-dialog")).toHaveCount(0);
      await expect(item.locator('[data-webui-space-favorite]')).toHaveAttribute("aria-pressed", "false");
      expect(await page.evaluate(() => window.__fixture.requests.filter((request) =>
        request.operation === "space" &&
        ["favorite", "rename", "deleteConfirm"].includes(request.body?.action),
      ).length)).toBe(0);

      const preview = page.getByTestId("webui-space-preview-dialog");
      await expect(preview).toBeVisible();
      await preview.getByRole("button", { name: "关闭文件预览" }).click();
      await expect(preview).toHaveCount(0);
      await page.evaluate(() => {
        if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
      });
      await page.mouse.move(0, 0);
      await expect(actions).toHaveCSS("opacity", "0");
      await expect(actions).toHaveCSS("pointer-events", "none");
    }
  }

  // Normal path after the fast probes: hover until the row is really visible,
  // then its actions work.
  const first = await revealActions(page, "hidden-a");
  await first.locator('[data-webui-space-favorite="hidden-a"]').click();
  await expect(first.locator('[data-webui-space-favorite="hidden-a"]')).toHaveAttribute("aria-pressed", "true");
  const second = await revealActions(page, "hidden-b");
  await second.locator('[data-webui-space-rename="hidden-b"]').click();
  const renameDialog = page.getByTestId("webui-space-name-dialog");
  await expect(renameDialog).toBeVisible();
  await renameDialog.locator('[data-webui-space-name-cancel="true"]').click();
  await expect(renameDialog).toHaveCount(0);
});

test("瀑布流在 reduced-motion、零时长及取消过渡后显示即可用", async ({ page }) => {
  await configureFixture(page, () => {
    const files = [
      {
        nodeId: "reduced-a",
        path: "/reduced-a.txt",
        name: "reduced-a.txt",
        type: "file",
        mimeType: "text/plain",
        sizeBytes: 5,
        updatedAt: 1_700_000_000_200,
        readonly: false,
        favorited: false,
      },
      {
        nodeId: "reduced-b",
        path: "/reduced-b.txt",
        name: "reduced-b.txt",
        type: "file",
        mimeType: "text/plain",
        sizeBytes: 5,
        updatedAt: 1_700_000_000_100,
        readonly: false,
        favorited: false,
      },
    ];
    window.__fixture.setSpaceState({
      folders: { "/": files },
      contents: { "reduced-a": "alpha", "reduced-b": "beta" },
    });
  });
  await openSpace(page);
  const item = page.locator('[data-webui-space-item="reduced-a"]');
  const actions = item.locator(".webui-space-row-actions");
  const favorite = item.locator('[data-webui-space-favorite="reduced-a"]');

  const reveal = async () => {
    await item.locator(".webui-space-name-button").hover();
    await expect(actions).toHaveCSS("opacity", "1");
    await expect(actions).toHaveCSS("pointer-events", "auto", { timeout: 2000 });
  };
  const hide = async () => {
    await page.evaluate(() => {
      if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
    });
    await page.mouse.move(0, 0);
    await expect(actions).toHaveCSS("opacity", "0");
    await expect(actions).toHaveCSS("pointer-events", "none");
  };

  // Reduced motion collapses the token to a near-zero duration.
  await page.emulateMedia({ reducedMotion: "reduce" });
  await reveal();
  await favorite.click();
  await expect(favorite).toHaveAttribute("aria-pressed", "true");
  await hide();

  // A zero-duration transition changes opacity without firing transitionend.
  await page.emulateMedia({ reducedMotion: "no-preference" });
  const zeroDuration = await page.addStyleTag({
    content: ".webui-space-row-actions { transition-duration: 0s !important; }",
  });
  await reveal();
  await favorite.click();
  await expect(favorite).toHaveAttribute("aria-pressed", "false");
  await hide();
  await zeroDuration.evaluate((node) => node.remove());

  // Leaving during the fade cancels the transition; the next hover has to
  // reveal and enable the actions again.
  const slow = await page.addStyleTag({
    content: ".webui-space-row-actions { transition-duration: 1s !important; }",
  });
  const box = await item.locator(".webui-space-name-button").boundingBox();
  expect(box).toBeTruthy();
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.waitForTimeout(80);
  const mid = await actions.evaluate((element) => ({
    opacity: Number.parseFloat(getComputedStyle(element).opacity),
    pointerEvents: getComputedStyle(element).pointerEvents,
  }));
  expect(mid.opacity).toBeGreaterThan(0);
  expect(mid.opacity).toBeLessThan(1);
  expect(mid.pointerEvents).toBe("none");
  await page.mouse.move(0, 0);
  await expect(actions).toHaveCSS("opacity", "0");
  await expect(actions).toHaveCSS("pointer-events", "none");
  await slow.evaluate((node) => node.remove());
  await reveal();
  await favorite.click();
  await expect(favorite).toHaveAttribute("aria-pressed", "true");
});
