// The transcript's scroll binding: the one auto-follow policy, its viewport, and
// the pin that keeps the last message in view.
//
// The transcript container (`ReplyTranscript.public.tsx`) renders; this binding
// owns the viewport. The policy lives here:
//
// One follower for the whole transcript, not one per way of arriving at it.
// Auto-follow is armed on a session change and when a turn goes live; a gesture
// releases it only when the viewport can answer that gesture; and the reader
// re-arms it by walking back to the end. A wheel at the bottom returns
// `"ignore"` rather than `"release"`, so it does not release the follower.
//
// The release has to happen inside the gesture handler, not in the scroll event
// that follows it. The browser applies the gesture's scroll in the frame's input
// step and then runs the resize steps, where the pin below drags the viewport
// back to the end; the scroll event is delivered after that. A release that
// waits for the scroll event therefore reads a viewport that is already back at
// the bottom, and the reader's gesture is undone by the very turn it happened in.
//
// Pinning cannot be a one-off either: after the first paint the content keeps
// growing (highlighting, images, markdown tables), and a single jump lands on the
// bottom of that frame's height, short of the real end by nearly a screen. The
// `ResizeObserver` here is what keeps it pinned.

import { useCallback, useLayoutEffect, useRef, type RefObject } from "react";

import { webuiReplyFrameScheduler as scheduler } from "../../../bindings/browser-effects.js";
import {
  webuiScrollBottomTop,
  webuiScrollFollowsAgain,
  webuiScrollIntent,
  webuiScrollMovedTowardEnd,
} from "../projection/transcript-scroll.js";

const TRANSCRIPT_VIEWPORT_SELECTOR = '[data-webui-session-scroll="true"]';

/**
 * The scroll viewport that carries the transcript.
 *
 * It is an ancestor rather than the transcript element itself, and both this
 * binding and the transcript's older-page restore need it, so the selector lives
 * here instead of being spelled out each time.
 */
export function transcriptViewport(element: Element | null): HTMLElement | undefined {
  return element?.closest<HTMLElement>(TRANSCRIPT_VIEWPORT_SELECTOR) ?? undefined;
}

/** Pin the viewport to the last message, when this follower is armed. */
function pinTranscriptToBottom(viewport: HTMLElement, armed: boolean): void {
  if (armed) viewport.scrollTop = webuiScrollBottomTop(viewport);
}

/**
 * Watch the transcript's own height, so content that grows after the first paint
 * (highlighting, images, tables) keeps being followed. Returns `undefined` where
 * the environment has no `ResizeObserver`; the caller has nothing to disconnect.
 */
function observeTranscriptHeight(
  element: Element,
  onResize: () => void,
): (() => void) | undefined {
  if (typeof ResizeObserver === "undefined") return undefined;
  const observer = new ResizeObserver(onResize);
  observer.observe(element);
  return () => observer.disconnect();
}

/**
 * Follow the transcript's end while the reader stays at it.
 *
 * The follower re-arms on a session change and when a turn goes live. That
 * transition is tracked here rather than passed in: this hook is the only reader
 * that needs it in a layout effect, and the transcript's own history reload
 * tracks the same pair for its own purpose (a turn settling). Each keeps its own
 * two-field ref so neither depends on the other's effect ordering.
 *
 * The content-driven pin lives in the resize observer rather than in a
 * layout effect. Both run before the reader sees the frame — a resize
 * observer is delivered after the browser has laid the new content out and
 * before it paints — but only the observer gets the scroll range for free.
 * A layout effect reads it while the layout is still dirty, which forces the
 * browser to lay the whole transcript out again on every streamed frame.
 */
export function useWebuiTranscriptScroll(input: {
  readonly transcriptRef: RefObject<HTMLElement | null>;
  readonly sessionId: string;
  readonly turnLive: boolean;
}): { readonly releaseAutoFollow: () => void } {
  const { transcriptRef, sessionId, turnLive } = input;
  const autoFollowRef = useRef(true);
  const previousTurnStateRef = useRef({ sessionId, turnLive });

  useLayoutEffect(() => {
    const transcript = transcriptRef.current;
    const viewport = transcriptViewport(transcript);
    if (!transcript || !viewport) return undefined;
    const previous = previousTurnStateRef.current;
    previousTurnStateRef.current = { sessionId, turnLive };
    if (previous.sessionId !== sessionId || (turnLive && !previous.turnLive)) {
      autoFollowRef.current = true;
    }
    return followContent(viewport, transcript, turnLive, autoFollowRef, false);
  }, [sessionId, transcriptRef, turnLive]);

  /** Paging up is the reader walking away from the end: hand control back, or
   *  the older messages arriving would drag the viewport to the bottom. */
  const releaseAutoFollow = useCallback(() => {
    autoFollowRef.current = false;
  }, []);

  return { releaseAutoFollow };
}

/** Give each mounted live card its own follow state, independent of the page. */
export function followThinkingContent(viewport: HTMLElement, content: HTMLElement): () => void {
  return followContent(viewport, content, true, { current: true }, true);
}

function followContent(
  viewport: HTMLElement,
  transcript: HTMLElement,
  turnLive: boolean,
  autoFollowRef: { current: boolean },
  nested: boolean,
): () => void {
  let lastTop = viewport.scrollTop;
  // Retarget one running frame loop on growth. Restarting a smooth scroll
  // for every chunk can leave the viewport permanently behind the reply.
  let target = 0;
  let lastFrame = 0;
  let cancelFrame: (() => void) | undefined;
  const advance = () => {
    cancelFrame = undefined;
    if (!autoFollowRef.current) return;
    const top = viewport.scrollTop;
    const gap = target - top;
    if (gap <= 2) {
      viewport.scrollTop = target;
      return;
    }
    const now = scheduler.now();
    const elapsed = Math.min(32, now - lastFrame);
    lastFrame = now;
    viewport.scrollTop = top + Math.max(1, gap * (1 - Math.exp(-elapsed / 50)));
    cancelFrame = scheduler.requestFrame(advance);
  };
  const followBottom = () => {
    if (!autoFollowRef.current) return;
    target = webuiScrollBottomTop(viewport);
    if (!turnLive || scheduler.prefersReducedMotion() || target <= viewport.scrollTop + 2) {
      cancelFrame?.();
      cancelFrame = undefined;
      viewport.scrollTop = target;
    } else if (!cancelFrame) {
      lastFrame = scheduler.now();
      cancelFrame = scheduler.requestFrame(advance);
    }
  };
  const onScroll = () => {
    const previousTop = lastTop;
    const currentTop = viewport.scrollTop;
    lastTop = currentTop;
    // 还在跟随时，滚动不改任何状态：贴底跟随自己的 pin 也是一次滚动。
    if (autoFollowRef.current) {
      // A scrollbar drag or keyboard scroll inside the card also releases it.
      if (nested && currentTop < previousTop && currentTop < webuiScrollBottomTop(viewport) - 2)
        autoFollowRef.current = false;
      return;
    }
    // 释放之后，只有读者自己走回末尾才重新跟随。
    const movedTowardEnd = webuiScrollMovedTowardEnd(previousTop, currentTop);
    if (webuiScrollFollowsAgain({ metrics: viewport, movedTowardEnd })) {
      autoFollowRef.current = true;
    }
  };
  const onIntent = (event: "wheel" | "touchmove", deltaY: number) => {
    if (webuiScrollIntent({ event, deltaY, metrics: viewport }) === "ignore") return;
    // 读者把视口从最新内容上带走了：现在就交还控制权。
    // 不能等 scroll 事件——浏览器在滚轮手势之后才滚动视口，而它在下一帧的
    // resize 步骤里就会先跑贴底 pin；等 scroll 事件到达时，视口已经被拽回
    // 底部，事件报告的仍是「读者在底部」，手势就白滚了。
    lastTop = viewport.scrollTop;
    autoFollowRef.current = false;
  };
  // Contained scroll gestures belong only to the card, even at its edges.
  const belongsToCard = (event: Event) => {
    if (nested || !(event.target instanceof Element)) return false;
    const card = event.target.closest("[data-webui-thinking-scroll]");
    return card && card.scrollHeight > card.clientHeight;
  };
  const onWheel = (event: WheelEvent) => {
    if (belongsToCard(event)) return;
    onIntent("wheel", event.deltaY);
  };
  let lastTouchY: number | undefined;
  const onTouchStart = (event: TouchEvent) => {
    lastTouchY = belongsToCard(event) ? undefined : event.touches[0]?.clientY;
  };
  const onTouchMove = (event: TouchEvent) => {
    const y = event.touches[0]?.clientY;
    if (lastTouchY === undefined || y === undefined) return;
    const deltaY = lastTouchY - y;
    lastTouchY = y;
    onIntent("touchmove", deltaY);
  };
  viewport.addEventListener("scroll", onScroll, { passive: true });
  viewport.addEventListener("wheel", onWheel, { passive: true });
  viewport.addEventListener("touchstart", onTouchStart, { passive: true });
  viewport.addEventListener("touchmove", onTouchMove, { passive: true });
  const stopObserving = observeTranscriptHeight(transcript, followBottom);
  pinTranscriptToBottom(viewport, autoFollowRef.current);
  return () => {
    cancelFrame?.();
    stopObserving?.();
    viewport.removeEventListener("scroll", onScroll);
    viewport.removeEventListener("wheel", onWheel);
    viewport.removeEventListener("touchstart", onTouchStart);
    viewport.removeEventListener("touchmove", onTouchMove);
  };
}
