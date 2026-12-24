// The session rail's section collapse and background refresh.
//
// A section collapse is local presentation state: the runtime write persists
// it, but the tree must stay mounted while the write settles and while any
// follow-up sidebar refresh runs. These tests read the intermediate frames,
// the DOM node identities, pinned geometry, selection and scroll before and
// after collapsing, rapid toggling and delayed/failed refreshes.

import { expect } from "@playwright/test";

import { configureFixture, openApp, test } from "./harness.mjs";

const SECTION_ID = "sec_test";

async function configureRail(page) {
  await configureFixture(page, () => {
    const projects = [
      {
        projectId: 1,
        projectKind: "workspace",
        workspaceDir: "/synthetic/workspace",
        pinned: false,
        hidden: false,
        orderIndex: 0,
        recentAtMs: 1_700_000_000_001,
        latestActivityAtMs: 1_700_000_000_001,
        sessionCount: 2,
      },
      {
        projectId: 2,
        projectKind: "workspace",
        workspaceDir: "/synthetic/other",
        pinned: false,
        hidden: false,
        orderIndex: 1,
        recentAtMs: 1_700_000_000_000,
        latestActivityAtMs: 1_700_000_000_000,
        sessionCount: 0,
      },
      ...Array.from({ length: 8 }, (_, index) => ({
        projectId: index + 3,
        projectKind: "workspace",
        workspaceDir: `/synthetic/project-${index}`,
        pinned: false,
        hidden: false,
        orderIndex: index + 2,
        recentAtMs: 1_699_999_000_000 - index,
        latestActivityAtMs: 1_699_999_000_000 - index,
        sessionCount: 0,
      })),
    ];
    window.__fixture.setProjects(projects);
    window.__railProjectRecords = projects;
    window.__fixture.setSidebarState({
      pins: [
        { item_type: "session", id: "B" },
        { item_type: "project", id: "/synthetic/other", project_key: "workspace:/synthetic/other" },
      ],
      sections: {
        sections: [{ id: "sec_test", name: "测试", createdAt: 1 }],
        assignments: { A: "sec_test" },
        projectAssignments: {},
        collapsed: {},
        sessionOrder: { sec_test: ["A"] },
        pinnedFrom: { sessions: {}, projects: {} },
        blockOrder: ["pinned", "sec_test"],
        imported: true,
      },
    });
  });
  await page.setViewportSize({ width: 1280, height: 520 });
  await openApp(page, "#session=A");
  await expect(page.locator('[data-webui-rail-section-id="sec_test"]')).toBeVisible();
  await expect(page.locator('[data-webui-session-link="A"]')).toBeVisible();
  await expect(page.locator(".webui-project-list-skeleton")).toHaveCount(0);
  await expect.poll(() => page.evaluate(() => window.__fixture.pending.length)).toBe(0);
}

async function installFrameSampler(page) {
  await page.evaluate(() => {
    window.__railFrames = [];
    window.__railSampling = true;
    const tick = () => {
      if (!window.__railSampling) return;
      window.__railFrames.push({
        skeleton: Boolean(document.querySelector(".webui-project-list-skeleton")),
        header: Boolean(document.querySelector('[data-webui-rail-section-id="sec_test"]')),
        sessionA: Boolean(document.querySelector('[data-webui-session-link="A"]')),
        pinned: Boolean(document.querySelector("[data-webui-pinned-order-item]")),
        scrollTop: document.querySelector(".webui-rail-scroll")?.scrollTop ?? null,
      });
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  });
}

async function stopSampler(page) {
  return page.evaluate(() => {
    window.__railSampling = false;
    return window.__railFrames;
  });
}

async function railSnapshot(page) {
  return page.evaluate(() => {
    const scroll = document.querySelector(".webui-rail-scroll");
    const header = document.querySelector('[data-webui-rail-section-id="sec_test"]');
    const section = document.querySelector('[data-webui-runtime-section="sec_test"]');
    const linkA = document.querySelector('[data-webui-session-link="A"]');
    const pinned = document.querySelector('[data-webui-pinned-order-item="session"]');
    const pinnedRect = pinned?.getBoundingClientRect();
    return {
      scrollTop: scroll?.scrollTop ?? null,
      scrollable: scroll ? scroll.scrollHeight > scroll.clientHeight : false,
      expanded: header?.getAttribute("aria-expanded"),
      disclosure: section?.querySelector("[data-webui-section-expanded]")?.getAttribute("data-webui-section-expanded"),
      activeA: linkA?.getAttribute("data-webui-session-active"),
      selectedHref: window.location.hash,
      pinnedTop: pinnedRect?.top ?? null,
      pinnedLeft: pinnedRect?.left ?? null,
      headerTag: header?.tagName,
      linkATag: linkA?.tagName,
      pinnedTag: pinned?.tagName,
    };
  });
}

async function holdRefreshRequests(page) {
  await page.evaluate(() => {
    window.__fixture.delayEvery("listSessions", {});
    window.__fixture.delayEvery("getSessionTree", {});
    window.__fixture.delayEvery("listVisibleProjects", {});
    window.__fixture.delayEvery("loadProjects", {});
    window.__fixture.delayEvery("getSidebarState", {});
    window.__railRequestStart = window.__fixture.requests.length;
  });
}

test.beforeEach(async ({ page }) => {
  page.on("pageerror", (error) => console.error("BROWSER_PAGE_ERROR", error.stack ?? error.message));
  page.on("console", (message) => {
    if (message.type() === "error") console.error("BROWSER_CONSOLE_ERROR", message.text());
  });
});

test("collapsing a session section keeps the tree mounted without a skeleton or refresh", async ({ page }, testInfo) => {
  await configureRail(page);
  const scroll = page.locator(".webui-rail-scroll");
  const header = page.locator('[data-webui-rail-section-id="sec_test"]');
  await header.evaluate((element) => element.scrollIntoView({ block: "center" }));
  const initialScroll = await scroll.evaluate((element) => element.scrollTop);
  expect(initialScroll).toBeGreaterThan(0);

  await installFrameSampler(page);
  await page.evaluate(() => {
    window.__railSidebarState = window.__fixture.sidebarState();
    window.__railNodes = {
      header: document.querySelector('[data-webui-rail-section-id="sec_test"]'),
      linkA: document.querySelector('[data-webui-session-link="A"]'),
      pinned: document.querySelector('[data-webui-pinned-order-item="session"]'),
      scroll: document.querySelector(".webui-rail-scroll"),
    };
    window.__railBefore = (() => {
      const pinned = document.querySelector('[data-webui-pinned-order-item="session"]').getBoundingClientRect();
      return { pinnedTop: pinned.top, pinnedLeft: pinned.left };
    })();
  });
  await holdRefreshRequests(page);

  const before = await railSnapshot(page);
  expect(before.selectedHref).toBe("#session=A");
  expect(before.activeA).toBe("true");
  await header.click();
  await page.waitForTimeout(180);
  await page.screenshot({ path: testInfo.outputPath("section-collapse.png") });

  const after = await railSnapshot(page);
  const observed = await page.evaluate(() => ({
    nodesUnchanged: window.__railNodes.header === document.querySelector('[data-webui-rail-section-id="sec_test"]')
      && window.__railNodes.linkA === document.querySelector('[data-webui-session-link="A"]')
      && window.__railNodes.pinned === document.querySelector('[data-webui-pinned-order-item="session"]')
      && window.__railNodes.scroll === document.querySelector(".webui-rail-scroll"),
    pinnedBefore: window.__railBefore,
    requests: window.__fixture.requests.slice(window.__railRequestStart).map((request) => request.operation),
    pending: window.__fixture.pending.map((entry) => entry.operation),
    serverCollapsed: window.__fixture.sidebarState()?.sections?.collapsed?.["sec_test"] === true,
  }));
  const frames = await stopSampler(page);

  expect(frames.length).toBeGreaterThan(0);
  expect(frames.some((frame) => frame.skeleton)).toBe(false);
  expect(frames.every((frame) => frame.header && frame.sessionA && frame.pinned)).toBe(true);
  expect(observed.nodesUnchanged).toBe(true);
  expect(observed.requests.filter((operation) => operation !== "updateSidebarSection")).toEqual([]);
  expect(observed.requests).toContain("updateSidebarSection");
  expect(observed.pending).toEqual([]);
  expect(observed.serverCollapsed).toBe(true);
  expect(after.expanded).toBe("false");
  expect(after.disclosure).toBe("false");
  expect(after.scrollTop).toBe(initialScroll);
  expect(after.pinnedTop).toBeCloseTo(observed.pinnedBefore.pinnedTop, 0);
  expect(after.pinnedLeft).toBeCloseTo(observed.pinnedBefore.pinnedLeft, 0);
  expect(after.activeA).toBe("true");
  expect(after.selectedHref).toBe("#session=A");

  // Expanding again is also local: the tree stays mounted and the persisted
  // state goes back to expanded.
  await installFrameSampler(page);
  await page.evaluate(() => {
    window.__railRequestStart = window.__fixture.requests.length;
  });
  await header.click();
  await page.waitForTimeout(120);
  const expanded = await railSnapshot(page);
  const expandObserved = await page.evaluate(() => ({
    pending: window.__fixture.pending.map((entry) => entry.operation),
    requests: window.__fixture.requests.slice(window.__railRequestStart).map((request) => request.operation),
    serverCollapsed: window.__fixture.sidebarState()?.sections?.collapsed?.["sec_test"] === true,
    nodesUnchanged: window.__railNodes.header === document.querySelector('[data-webui-rail-section-id="sec_test"]')
      && window.__railNodes.linkA === document.querySelector('[data-webui-session-link="A"]')
      && window.__railNodes.pinned === document.querySelector('[data-webui-pinned-order-item="session"]')
      && window.__railNodes.scroll === document.querySelector(".webui-rail-scroll"),
  }));
  const expandFrames = await stopSampler(page);
  expect(expandFrames.some((frame) => frame.skeleton)).toBe(false);
  expect(expandObserved.requests.filter((operation) => operation !== "updateSidebarSection")).toEqual([]);
  expect(expandObserved.pending).toEqual([]);
  expect(expandObserved.serverCollapsed).toBe(false);
  expect(expandObserved.nodesUnchanged).toBe(true);
  expect(expanded.expanded).toBe("true");
  expect(expanded.disclosure).toBe("true");
  expect(expanded.scrollTop).toBe(initialScroll);
  expect(expanded.activeA).toBe("true");
});

test("a section collapse applies before its write settles and rapid toggles keep the last click", async ({ page }) => {
  await configureRail(page);
  const header = page.locator('[data-webui-rail-section-id="sec_test"]');
  await header.evaluate((element) => element.scrollIntoView({ block: "center" }));
  const initialScroll = await page.locator(".webui-rail-scroll").evaluate((element) => element.scrollTop);
  expect(initialScroll).toBeGreaterThan(0);
  await installFrameSampler(page);
  await page.evaluate(() => {
    window.__railNodes = {
      header: document.querySelector('[data-webui-rail-section-id="sec_test"]'),
      linkA: document.querySelector('[data-webui-session-link="A"]'),
      pinned: document.querySelector('[data-webui-pinned-order-item="session"]'),
    };
    window.__railBeforeTop = document.querySelector('[data-webui-pinned-order-item="session"]').getBoundingClientRect().top;
    window.__railBeforeScroll = document.querySelector(".webui-rail-scroll").scrollTop;
    window.__fixture.delayEvery("updateSidebarSection", {});
    window.__railRequestStart = window.__fixture.requests.length;
  });
  await header.click();
  await expect(header).toHaveAttribute("aria-expanded", "false");
  await expect(page.locator('[data-webui-runtime-section="sec_test"] [data-webui-section-expanded]')).toHaveAttribute("data-webui-section-expanded", "false");
  await page.waitForTimeout(70);
  expect(await page.evaluate(() => window.__fixture.pending.filter((entry) => entry.operation === "updateSidebarSection").length)).toBe(1);
  const immediate = await page.evaluate(() => ({
    skeleton: Boolean(document.querySelector(".webui-project-list-skeleton")),
    requests: window.__fixture.requests.slice(window.__railRequestStart).map((request) => request.operation),
  }));
  expect(immediate.skeleton).toBe(false);
  expect(immediate.requests.every((operation) => operation === "updateSidebarSection")).toBe(true);

  // Resolve the first write; the tree may not blink or refetch as a result.
  await page.evaluate(() => {
    const state = window.__fixture.sidebarState();
    state.sections.collapsed.sec_test = true;
    window.__fixture.setSidebarState(state);
    window.__fixture.resolve("updateSidebarSection", { section: "sec_test", collapsed: true }, {
      section_id: "sec_test",
      name: "测试",
      collapsed: true,
    });
  });
  await page.waitForTimeout(80);
  await expect(header).toHaveAttribute("aria-expanded", "false");

  // Three quick toggles leave three writes in flight. Resolve them out of
  // order: the latest click (expanded) must remain the rendered state.
  await page.evaluate(() => {
    window.__railQuickStart = window.__fixture.requests.length;
  });
  await header.click();
  await expect(header).toHaveAttribute("aria-expanded", "true");
  await header.click();
  await expect(header).toHaveAttribute("aria-expanded", "false");
  await header.click();
  await expect(header).toHaveAttribute("aria-expanded", "true");
  await expect.poll(() => page.evaluate(() =>
    window.__fixture.pending
      .filter((entry) => entry.operation === "updateSidebarSection")
      .map((entry) => entry.body.collapsed),
  )).toEqual([false, true, false]);
  await page.evaluate(() => window.__fixture.resolve("updateSidebarSection", { collapsed: true }, {
    section_id: "sec_test",
    name: "测试",
    collapsed: true,
  }));
  await page.waitForTimeout(40);
  await expect(header).toHaveAttribute("aria-expanded", "true");
  await page.evaluate(() => {
    window.__fixture.resolve("updateSidebarSection", { section: "sec_test", collapsed: false }, {
      section_id: "sec_test",
      name: "测试",
      collapsed: false,
    });
    window.__fixture.resolve("updateSidebarSection", { section: "sec_test", collapsed: false }, {
      section_id: "sec_test",
      name: "测试",
      collapsed: false,
    });
  });
  await page.waitForTimeout(100);
  const quick = await page.evaluate(() => ({
    requests: window.__fixture.requests.slice(window.__railQuickStart).map((request) => request.operation),
    pending: window.__fixture.pending.map((entry) => entry.operation),
    nodesUnchanged: window.__railNodes.header === document.querySelector('[data-webui-rail-section-id="sec_test"]')
      && window.__railNodes.linkA === document.querySelector('[data-webui-session-link="A"]')
      && window.__railNodes.pinned === document.querySelector('[data-webui-pinned-order-item="session"]'),
    pinnedTop: document.querySelector('[data-webui-pinned-order-item="session"]').getBoundingClientRect().top,
    pinnedBeforeTop: window.__railBeforeTop,
    scrollTop: document.querySelector(".webui-rail-scroll").scrollTop,
    scrollBefore: window.__railBeforeScroll,
  }));
  const frames = await stopSampler(page);
  expect(frames.some((frame) => frame.skeleton)).toBe(false);
  expect(quick.requests.every((operation) => operation === "updateSidebarSection")).toBe(true);
  expect(quick.pending).toEqual([]);
  expect(quick.nodesUnchanged).toBe(true);
  expect(quick.pinnedTop).toBeCloseTo(quick.pinnedBeforeTop, 0);
  expect(quick.scrollTop).toBe(quick.scrollBefore);
  await expect(header).toHaveAttribute("aria-expanded", "true");
});

test("a background sidebar refresh keeps the mounted tree, pinned position, selection and scroll", async ({ page }, testInfo) => {
  await configureRail(page);
  const scroll = page.locator(".webui-rail-scroll");
  await scroll.evaluate((element) => {
    element.scrollTop = 20;
  });
  await installFrameSampler(page);
  await page.evaluate(() => {
    window.__railSidebarState = window.__fixture.sidebarState();
    window.__railNodes = {
      header: document.querySelector('[data-webui-rail-section-id="sec_test"]'),
      linkA: document.querySelector('[data-webui-session-link="A"]'),
      pinned: document.querySelector('[data-webui-pinned-order-item="session"]'),
      scroll: document.querySelector(".webui-rail-scroll"),
    };
    window.__railBeforeTop = document.querySelector('[data-webui-pinned-order-item="session"]').getBoundingClientRect().top;
  });
  await holdRefreshRequests(page);
  await page.evaluate(() => window.__fixture.emitEvent({
    type: "sidebar.changed",
    payload: { scope: "sections" },
    timestamp: 1_700_000_000_500,
    source: "synthetic",
  }));
  await expect.poll(() => page.evaluate(() =>
    window.__fixture.pending.some((entry) => entry.operation === "listSessions"),
  )).toBe(true);
  await page.waitForTimeout(140);
  await page.screenshot({ path: testInfo.outputPath("background-refresh-pending.png") });
  const during = await page.evaluate(() => ({
    skeleton: Boolean(document.querySelector(".webui-project-list-skeleton")),
    nodesUnchanged: window.__railNodes.header === document.querySelector('[data-webui-rail-section-id="sec_test"]')
      && window.__railNodes.linkA === document.querySelector('[data-webui-session-link="A"]')
      && window.__railNodes.pinned === document.querySelector('[data-webui-pinned-order-item="session"]')
      && window.__railNodes.scroll === document.querySelector(".webui-rail-scroll"),
    pinnedTop: document.querySelector('[data-webui-pinned-order-item="session"]').getBoundingClientRect().top,
    pinnedBeforeTop: window.__railBeforeTop,
    scrollTop: document.querySelector(".webui-rail-scroll").scrollTop,
    activeA: document.querySelector('[data-webui-session-link="A"]')?.getAttribute("data-webui-session-active"),
    selectedHref: window.location.hash,
  }));
  expect(during.skeleton).toBe(false);
  expect(during.nodesUnchanged).toBe(true);
  expect(during.pinnedTop).toBeCloseTo(during.pinnedBeforeTop, 0);
  expect(during.scrollTop).toBe(20);
  expect(during.activeA).toBe("true");
  expect(during.selectedHref).toBe("#session=A");

  // Deliver the background answers with a renamed session; the DOM stays
  // mounted and the refresh lands in place.
  await page.evaluate(() => {
    const updated = {
      sessionId: "A",
      agentName: "synthetic-A",
      title: "Updated session A",
      createdAt: 1_700_000_000_000,
      updatedAt: 1_700_000_000_001,
      workspaceDir: "/synthetic/workspace",
    };
    const sessions = [
      updated,
      {
        sessionId: "B",
        agentName: "synthetic-B",
        title: "Synthetic session B",
        createdAt: 1_700_000_000_001,
        updatedAt: 1_700_000_000_002,
        workspaceDir: "/synthetic/workspace",
      },
    ];
    if (window.__fixture.pending.some((entry) => entry.operation === "listSessions")) {
      window.__fixture.resolveAllPending("listSessions", {}, { sessions, hasMore: false });
    }
    if (window.__fixture.pending.some((entry) => entry.operation === "getSessionTree")) {
      window.__fixture.resolveAllPending("getSessionTree", {}, {
        sessions: [{ session: updated, childSessions: [] }],
        hasMore: false,
      });
    }
    if (window.__fixture.pending.some((entry) => entry.operation === "listVisibleProjects")) {
      window.__fixture.resolveAllPending("listVisibleProjects", {}, window.__railProjectRecords);
    }
    if (window.__fixture.pending.some((entry) => entry.operation === "getSidebarState")) {
      window.__fixture.resolveAllPending("getSidebarState", {}, window.__railSidebarState);
    }
  });
  await expect.poll(() => page.evaluate(() =>
    document.querySelector('[data-webui-session-link="A"]')?.textContent ?? "",
  )).toContain("Updated session A");
  const finished = await page.evaluate(() => ({
    skeleton: Boolean(document.querySelector(".webui-project-list-skeleton")),
    nodesUnchanged: window.__railNodes.header === document.querySelector('[data-webui-rail-section-id="sec_test"]')
      && window.__railNodes.linkA === document.querySelector('[data-webui-session-link="A"]')
      && window.__railNodes.pinned === document.querySelector('[data-webui-pinned-order-item="session"]')
      && window.__railNodes.scroll === document.querySelector(".webui-rail-scroll"),
    pinnedTop: document.querySelector('[data-webui-pinned-order-item="session"]').getBoundingClientRect().top,
    pinnedBeforeTop: window.__railBeforeTop,
    scrollTop: document.querySelector(".webui-rail-scroll").scrollTop,
    activeA: document.querySelector('[data-webui-session-link="A"]')?.getAttribute("data-webui-session-active"),
    selectedHref: window.location.hash,
    pending: window.__fixture.pending.map((entry) => entry.operation),
  }));
  const frames = await stopSampler(page);
  expect(frames.some((frame) => frame.skeleton)).toBe(false);
  expect(frames.every((frame) => frame.header && frame.sessionA && frame.pinned)).toBe(true);
  expect(finished.skeleton).toBe(false);
  expect(finished.nodesUnchanged).toBe(true);
  expect(finished.pinnedTop).toBeCloseTo(finished.pinnedBeforeTop, 0);
  expect(finished.scrollTop).toBe(20);
  expect(finished.activeA).toBe("true");
  expect(finished.selectedHref).toBe("#session=A");
  expect(finished.pending).toEqual([]);
});

test("a failed background refresh keeps the mounted rail and its content", async ({ page }) => {
  await configureRail(page);
  await page.locator(".webui-rail-scroll").evaluate((element) => {
    element.scrollTop = 18;
  });
  await installFrameSampler(page);
  await page.evaluate(() => {
    window.__railNodes = {
      header: document.querySelector('[data-webui-rail-section-id="sec_test"]'),
      linkA: document.querySelector('[data-webui-session-link="A"]'),
      pinned: document.querySelector('[data-webui-pinned-order-item="session"]'),
      scroll: document.querySelector(".webui-rail-scroll"),
    };
    window.__railBeforeTop = document.querySelector('[data-webui-pinned-order-item="session"]').getBoundingClientRect().top;
    window.__fixture.setResponse("listSessions", {
      __fixtureRefusal: { code: "SESSION_LIST_FAILED", message: "synthetic refresh failure" },
    });
    window.__fixture.setResponse("getSessionTree", {
      __fixtureRefusal: { code: "SESSION_TREE_FAILED", message: "synthetic tree failure" },
    });
  });
  await page.evaluate(() => window.__fixture.emitEvent({
    type: "sidebar.changed",
    payload: { scope: "sections" },
    timestamp: 1_700_000_000_600,
    source: "synthetic",
  }));
  await expect.poll(() => page.evaluate(() =>
    window.__fixture.requests.filter((request) => request.operation === "listSessions").length,
  )).toBeGreaterThan(1);
  await page.waitForTimeout(160);
  const failed = await page.evaluate(() => ({
    skeleton: Boolean(document.querySelector(".webui-project-list-skeleton")),
    nodesUnchanged: window.__railNodes.header === document.querySelector('[data-webui-rail-section-id="sec_test"]')
      && window.__railNodes.linkA === document.querySelector('[data-webui-session-link="A"]')
      && window.__railNodes.pinned === document.querySelector('[data-webui-pinned-order-item="session"]')
      && window.__railNodes.scroll === document.querySelector(".webui-rail-scroll"),
    linkAVisible: Boolean(document.querySelector('[data-webui-session-link="A"]')?.getBoundingClientRect().height),
    pinnedTop: document.querySelector('[data-webui-pinned-order-item="session"]').getBoundingClientRect().top,
    pinnedBeforeTop: window.__railBeforeTop,
    scrollTop: document.querySelector(".webui-rail-scroll").scrollTop,
    activeA: document.querySelector('[data-webui-session-link="A"]')?.getAttribute("data-webui-session-active"),
    selectedHref: window.location.hash,
  }));
  const frames = await stopSampler(page);
  expect(frames.some((frame) => frame.skeleton)).toBe(false);
  expect(frames.every((frame) => frame.header && frame.sessionA && frame.pinned)).toBe(true);
  expect(failed.skeleton).toBe(false);
  expect(failed.nodesUnchanged).toBe(true);
  expect(failed.linkAVisible).toBe(true);
  expect(failed.pinnedTop).toBeCloseTo(failed.pinnedBeforeTop, 0);
  expect(failed.scrollTop).toBe(18);
  expect(failed.activeA).toBe("true");
  expect(failed.selectedHref).toBe("#session=A");
});

test("a failed section write rolls back the optimistic collapse without refreshing the rail", async ({ page }) => {
  await configureRail(page);
  const header = page.locator('[data-webui-rail-section-id="sec_test"]');
  await header.evaluate((element) => element.scrollIntoView({ block: "center" }));
  const initialScroll = await page.locator(".webui-rail-scroll").evaluate((element) => element.scrollTop);
  expect(initialScroll).toBeGreaterThan(0);
  await installFrameSampler(page);
  await page.evaluate(() => {
    window.__railNodes = {
      header: document.querySelector('[data-webui-rail-section-id="sec_test"]'),
      linkA: document.querySelector('[data-webui-session-link="A"]'),
      pinned: document.querySelector('[data-webui-pinned-order-item="session"]'),
      scroll: document.querySelector(".webui-rail-scroll"),
    };
    window.__railBeforeTop = document.querySelector('[data-webui-pinned-order-item="session"]').getBoundingClientRect().top;
    window.__railRequestStart = window.__fixture.requests.length;
    window.__fixture.refuseOperation("updateSidebarSection", "SECTION_WRITE_FAILED", "synthetic section write failure");
  });
  await header.click();
  await expect.poll(() => page.evaluate(() =>
    window.__fixture.requests.slice(window.__railRequestStart).some(
      (request) => request.operation === "updateSidebarSection",
    ),
  )).toBe(true);
  await expect(header).toHaveAttribute("aria-expanded", "true");
  await page.waitForTimeout(100);
  const observed = await page.evaluate(() => ({
    expanded: document.querySelector('[data-webui-rail-section-id="sec_test"]')?.getAttribute("aria-expanded"),
    disclosure: document.querySelector('[data-webui-runtime-section="sec_test"] [data-webui-section-expanded]')?.getAttribute("data-webui-section-expanded"),
    serverCollapsed: window.__fixture.sidebarState()?.sections?.collapsed?.["sec_test"] === true,
    requests: window.__fixture.requests.slice(window.__railRequestStart).map((request) => request.operation),
    nodesUnchanged: window.__railNodes.header === document.querySelector('[data-webui-rail-section-id="sec_test"]')
      && window.__railNodes.linkA === document.querySelector('[data-webui-session-link="A"]')
      && window.__railNodes.pinned === document.querySelector('[data-webui-pinned-order-item="session"]')
      && window.__railNodes.scroll === document.querySelector(".webui-rail-scroll"),
    pinnedTop: document.querySelector('[data-webui-pinned-order-item="session"]').getBoundingClientRect().top,
    pinnedBeforeTop: window.__railBeforeTop,
    scrollTop: document.querySelector(".webui-rail-scroll").scrollTop,
  }));
  const frames = await stopSampler(page);
  expect(frames.some((frame) => frame.skeleton)).toBe(false);
  expect(observed.expanded).toBe("true");
  expect(observed.disclosure).toBe("true");
  expect(observed.serverCollapsed).toBe(false);
  expect(observed.requests.every((operation) => operation === "updateSidebarSection")).toBe(true);
  expect(observed.nodesUnchanged).toBe(true);
  expect(observed.pinnedTop).toBeCloseTo(observed.pinnedBeforeTop, 0);
  expect(observed.scrollTop).toBe(initialScroll);
  expect(await page.locator('[data-webui-session-link="A"]').getAttribute("data-webui-session-active")).toBe("true");
  expect(await page.evaluate(() => window.location.hash)).toBe("#session=A");
});
