import { expect } from "@playwright/test";
import { writeFile } from "node:fs/promises";

import { attachJsonEvidence, configureFixture, emitAgentMessage, emitStream, openApp, startTurn, switchSession, test } from "./harness.mjs";

test.beforeEach(async ({ page }) => {
  page.on("pageerror", (error) => console.error("BROWSER_PAGE_ERROR", error.stack ?? error.message));
  page.on("console", (message) => { if (message.type() === "error") console.error("BROWSER_CONSOLE_ERROR", message.text()); });
});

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
