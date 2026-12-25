// The transcript's scroll binding (plan §6: scroll is one of the responsibilities
// cut out of the large transcript).
//
// These cases exist because the extraction could silently drop the follower: a
// refactor that removed the two effects would still render a transcript and still
// pass every fence case, while the reader at the end of a growing answer would
// stop being followed. The first case is the one that fails when the follower is
// gone; the second pins the other half of the policy (a gesture the viewport can
// answer releases it, and nothing re-arms it until the reader returns to the end).
//
// The third case is the one the reader actually hits: a wheel over a live turn.
// The follower used to answer the wheel from the scroll event that follows it,
// and the browser runs that event after the pin has already dragged the viewport
// back to the end — so the gesture was undone by the turn it happened in.

import { expect } from "@playwright/test";

import { attachJsonEvidence, emitStream, openApp, startTurn, test } from "./harness.mjs";

const VIEWPORT = '[data-webui-session-scroll="true"]';

/** How far the viewport's end is below the fold. 0 means pinned to the end. */
const endGap = (page) =>
  page.locator(VIEWPORT).evaluate(
    (element) => element.scrollHeight - element.clientHeight - element.scrollTop,
  );

const scrollTop = (page) => page.locator(VIEWPORT).evaluate((element) => element.scrollTop);

async function setScrollTop(page, value) {
  await page.locator(VIEWPORT).evaluate((element, top) => new Promise((resolve) => {
    const previous = element.scrollTop;
    // Let the binding observe each synthetic step before the next assignment:
    // the browser otherwise coalesces "away, then back" into one end position.
    const onScroll = () => resolve();
    element.addEventListener("scroll", onScroll, { once: true });
    element.scrollTop = top;
    if (element.scrollTop === previous) {
      element.removeEventListener("scroll", onScroll);
      resolve();
    }
  }), value);
}

/** One assistant chunk with its own message id, so the transcript grows. */
async function wheelOverViewport(page, deltaY) {
  const box = await page.locator(VIEWPORT).boundingBox();
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.wheel(0, deltaY);
}

async function grow(page, msgId, lines = 24) {
  await emitStream(page, "A", {
    dataJson: JSON.stringify({
      type: "agent_message_chunk",
      agent_message_chunk: {
        msgId,
        msgContent: Array.from({ length: lines }, (_, index) => `行 ${index}：${"内容".repeat(12)}`).join("\n"),
      },
    }),
  });
}

/** Boot on A in a live turn with a transcript long enough to scroll. */
async function scrollableLiveTranscript(page) {
  await openApp(page);
  await startTurn(page, "A", "hello");
  // Several messages, and a viewport deep enough to have a middle: a barely
  // scrollable transcript cannot express "the reader is away from the end".
  for (const msgId of ["seed-1", "seed-2", "seed-3", "seed-4"]) {
    await grow(page, msgId, 40);
  }
  await expect
    .poll(() =>
      page
        .locator(VIEWPORT)
        .evaluate((element) => element.scrollHeight - element.clientHeight),
    )
    .toBeGreaterThan(500);
}

test("burst thinking lists scroll inside the card without moving the transcript or status", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await scrollableLiveTranscript(page);
  const emit = (thinking_content) => emitStream(page, "A", {
    dataJson: JSON.stringify({ type: "agent_message_chunk", agent_message_chunk: { msg_id: "burst", thinking_content } }),
  });
  await emit(Array.from({ length: 18 }, (_, i) => "思考步骤 " + i).join("\n\n") + "\n\n");
  const thinking = page.locator('.webui-thinking-detail-content');
  await expect(thinking).toBeVisible();
  await expect(page.locator('[data-webui-thinking-block] button')).toHaveCount(0);
  const cardGap = () => thinking.evaluate((el) => el.scrollHeight - el.clientHeight - el.scrollTop);
  await expect.poll(cardGap).toBeLessThanOrEqual(1);
  await expect.poll(() => endGap(page)).toBeLessThanOrEqual(1);
  await expect(thinking.locator("[data-webui-reply-reveal]")).toHaveCount(0);
  const sentence = "Frame path from the top tube to the seat tube and down to the bottom bracket. Repeat the curve with a lighter highlight.";
  const items = Array.from({ length: 7 }, (_, i) => "第" + i + "项内容需要立即可读");
  const frames = await thinking.evaluate(async (root, { selector, sentence, items }) => {
    const viewport = document.querySelector(selector);
    const samples = [];
    const append = (thinking_content) => window.__fixture.emitStream("A", {
      dataJson: JSON.stringify({ type: "agent_message_chunk", agent_message_chunk: { msg_id: "burst", thinking_content } }),
    });
    const top = root.scrollTop;
    const status = document.querySelector(".webui-turn-live-activity");
    append(items.map((item) => "- " + item).join("\n"));
    let appended = false;
    const start = performance.now();
    while (performance.now() - start < 950) {
      await new Promise(requestAnimationFrame);
      const spans = [...root.querySelectorAll("[data-webui-reply-reveal]")];
      const opacity = spans.map((el) => Number(getComputedStyle(el).opacity));
      samples.push({
        offset: root.scrollTop - top,
        pageTop: viewport.scrollTop,
        statusTop: status.getBoundingClientRect().top,
        cardHeight: root.clientHeight,
        text: spans.map((el) => el.textContent).join("").replaceAll("- ", ""),
        glyphs: spans.filter((el) => el.textContent.length > 0).length,
        color: spans[0] && getComputedStyle(spans[0]).color,
        count: spans.reduce((n, el) => n + el.textContent.length, 0),
        opacity,
      });
      if (spans.length && !appended) {
        appended = true;
        append(sentence);
      }
    }
    return samples;
  }, { selector: VIEWPORT, sentence, items });
  await attachJsonEvidence("burst-readability.json", frames);

  // All seven entries and the follow-up sentence should fade, including the
  // start of each packet. Old paragraphs must stay out of the animation.
  // The plain-text fallback can include literal "- " before Markdown parses.
  expect(frames.find((f) => f.count)?.text).toBe(items.join(""));
  expect(frames.some((f) => f.text === items.join("") + sentence)).toBe(true);
  expect(frames.some(({ opacity }) => opacity[0] - opacity.at(-1) > 0.3)).toBe(true);
  expect(frames.at(-1).count).toBe(0);
  // A plain-text fallback may also wrap line breaks. Count only actual text.
  expect(frames.every((frame) => frame.glyphs === frame.count)).toBe(true);
  expect(frames.some(({ opacity }) => new Set(opacity.filter((v) => v > 0 && v < 1)).size > 8)).toBe(true);
  for (const { opacity } of frames) {
    expect(opacity.every((v, i) => i === 0 || v <= opacity[i - 1] + 0.02)).toBe(true);
  }
  for (const key of ["pageTop", "statusTop", "cardHeight"]) {
    const values = frames.map((frame) => frame[key]);
    expect(Math.max(...values) - Math.min(...values)).toBeLessThanOrEqual(1);
  }
  expect(frames[0].cardHeight).toBeLessThanOrEqual(224);
  const distance = frames.at(-1).offset;
  expect(distance).toBeGreaterThan(100);
  expect(frames.some((f) => f.offset > 0 && f.offset < distance * 0.75)).toBe(true);
  await expect.poll(cardGap).toBeLessThanOrEqual(1);
  await thinking.hover();
  await page.mouse.wheel(0, -150);
  await expect.poll(cardGap).toBeGreaterThan(100);
  const before = await thinking.evaluate((el) => el.scrollTop);
  await emit("\n\nMore reasoning while reading earlier lines.");
  await expect(thinking).toContainText("More reasoning");
  await page.waitForTimeout(350);
  expect(await thinking.evaluate((el) => el.scrollTop)).toBe(before);
  await page.mouse.wheel(0, 2000);
  await expect.poll(cardGap).toBeLessThanOrEqual(1);
  await emit("\n\n```js\nconst sample = 1;\n```\n\nFollow again.");
  await expect(thinking).toContainText("Follow again.");
  await expect.poll(cardGap).toBeLessThanOrEqual(1);
  await page.screenshot({ path: test.info().outputPath("thinking-card.png") });
  await grow(page, "after-card");
  await expect.poll(() => scrollTop(page)).toBeGreaterThan(frames[0].pageTop);
  await expect.poll(() => endGap(page)).toBeLessThanOrEqual(1);
});

test("a growing transcript keeps following its end while the reader is there", async ({ page }) => {
  await scrollableLiveTranscript(page);
  // Armed on the turn going live: the newest content is already in view.
  await expect.poll(() => endGap(page)).toBeLessThanOrEqual(4);

  // Moved away without a gesture. The policy only releases the follower on a
  // gesture the viewport can answer, so this must NOT release it.
  await setScrollTop(page, 0);
  await grow(page, "m2", 40);
  // Content that arrives while the follower is armed brings the end back into
  // view — including the growth that happens after the first paint, which is what
  // the height observer inside the binding is for.
  await expect.poll(() => endGap(page)).toBeLessThanOrEqual(4);
});

test("the follower pins again once the reader is back at the end", async ({ page }) => {
  await scrollableLiveTranscript(page);
  await expect.poll(() => endGap(page)).toBeLessThanOrEqual(4);

  // Walk away mid-transcript with a wheel the viewport can answer. Whether the
  // release then *holds* is not asserted here: a turn going live re-arms the
  // follower by design, and the fixture's stream cannot distinguish "the same
  // turn kept growing" from "a new turn started" reliably enough for that
  // assertion to mean something. The release decision itself is pure and unit
  // tested in `transcript-scroll.test.ts` (the wheel at a boundary is ignored,
  // the wheel that can move the viewport is not).
  const bottomTop = await page
    .locator(VIEWPORT)
    .evaluate((element) => element.scrollHeight - element.clientHeight);
  await setScrollTop(page, Math.floor(bottomTop / 2));
  await page.locator(VIEWPORT).evaluate((element) => {
    element.dispatchEvent(new WheelEvent("wheel", { deltaY: -120, bubbles: true }));
  });
  await setScrollTop(page, Math.floor(bottomTop / 2) + 20);

  // Back at the end: the next growth is followed again.
  await setScrollTop(page, 100000);
  await expect.poll(() => endGap(page)).toBeLessThanOrEqual(4);
  // setScrollTop has waited for the native event, so the binding has observed
  // both leaving and returning before the stream grows again.
  await grow(page, "m2", 40);
  await expect.poll(() => endGap(page)).toBeLessThanOrEqual(4);
});

test("a wheel over a live turn keeps the reader's position", async ({ page }) => {
  await scrollableLiveTranscript(page);
  await expect.poll(() => endGap(page)).toBeLessThanOrEqual(4);

  // A real wheel over the transcript: the browser scrolls the viewport, and the
  // turn keeps streaming underneath the reader.
  await wheelOverViewport(page, -120);
  await expect.poll(() => endGap(page)).toBeGreaterThan(50);
  const held = await scrollTop(page);
  const gapBefore = await endGap(page);

  // The next chunk arrives. The follower must not take the viewport back: the
  // reader's position is where the reader put it.
  await grow(page, "m2", 40);
  await expect.poll(() => endGap(page)).toBeGreaterThan(gapBefore + 200);
  expect(Math.abs((await scrollTop(page)) - held)).toBeLessThanOrEqual(8);
});

test("the follower takes over again once the reader walks back to the end", async ({ page }) => {
  await scrollableLiveTranscript(page);
  await expect.poll(() => endGap(page)).toBeLessThanOrEqual(4);

  await wheelOverViewport(page, -120);
  await expect.poll(() => endGap(page)).toBeGreaterThan(50);

  // The reader walks back down to the newest content.
  await wheelOverViewport(page, 4000);
  await expect.poll(() => endGap(page)).toBeLessThanOrEqual(4);

  // The turn keeps streaming, and the end stays in view.
  await grow(page, "m2", 40);
  await expect.poll(() => endGap(page)).toBeLessThanOrEqual(4);
});
