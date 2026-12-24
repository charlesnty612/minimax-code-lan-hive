// Live streaming markdown: bounded incremental window plus the per-frame reveal
// budget (4 runs of at most 24 code points each, staggered 0/10/20/30ms by CSS).
// Anything beyond the budget is committed to the same render without a marker.
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactElement } from "react";
import {
  REPLY_REVEAL_RUN_MAX_CODE_POINTS,
  REPLY_REVEAL_SLOT_COUNT,
  type ReplyFrameScheduler,
} from "../contracts/reply-stream.js";
import {
  markdownBlockKey,
  type MarkdownBlock,
  type MarkdownRevealRange,
  type MarkdownRevealSlot,
} from "../../markdown/contracts/markdown.js";
import type { MarkdownFileReference } from "../../markdown/contracts/file-reference.js";
import {
  markdownWindowBlocks,
  updateMarkdownWindow,
  type MarkdownWindowState,
} from "../../markdown/projection/incremental-window.public.js";
import { MarkdownDocument } from "../../markdown/ui/MarkdownDocument.public.js";
import { webuiReplyFrameScheduler } from "../../../bindings/browser-effects.js";



/** How many automatic continuation frames one source may request. */
const REPLY_MARKDOWN_SLICE_ATTEMPTS = 8;

export interface ReplyRevealReportOptions {
  /** Text already present on first mount is not replayed; only growth reveals. */
  readonly settledOnMount?: boolean;
}

export interface ReplyRevealAllocator {
  /**
   * Records one text surface for the current frame and returns the reveal runs
   * it may animate. Safe to call after render (never during it): repeated calls
   * for the same key in one frame are idempotent.
   */
  readonly report: (
    key: string,
    source: string,
    active: boolean,
    options?: ReplyRevealReportOptions,
  ) => readonly MarkdownRevealRange[];
  /** Closes the frame and makes the reported lengths the committed baseline. */
  readonly commit: () => void;
}

interface RevealEntry {
  readonly source: string;
  readonly ranges: readonly MarkdownRevealRange[];
}

interface RevealFrame {
  readonly entries: Map<string, RevealEntry>;
  readonly lengths: Map<string, number>;
  slotsUsed: number;
}

export function createReplyRevealAllocator(): ReplyRevealAllocator {
  const committed = new Map<string, number>();
  let frame: RevealFrame | undefined;
  let closeScheduled = false;

  const commit = (): void => {
    if (!frame) return;
    for (const [key, length] of frame.lengths) committed.set(key, length);
    frame = undefined;
  };

  const scheduleClose = (): void => {
    if (closeScheduled) return;
    closeScheduled = true;
    const run = (): void => {
      closeScheduled = false;
      commit();
    };
    if (typeof queueMicrotask === "function") queueMicrotask(run);
    else void Promise.resolve().then(run);
  };

  const report = (
    key: string,
    source: string,
    active: boolean,
    options?: ReplyRevealReportOptions,
  ): readonly MarkdownRevealRange[] => {
    if (!frame) {
      frame = { entries: new Map(), lengths: new Map(), slotsUsed: 0 };
      scheduleClose();
    }
    const current = frame;
    const existing = current.entries.get(key);
    if (existing && existing.source === source) return existing.ranges;
    const previous = committed.get(key);
    current.lengths.set(key, source.length);
    const skipOnMount = previous === undefined && options?.settledOnMount === true;
    if (!active || skipOnMount) {
      current.entries.set(key, { source, ranges: [] });
      return [];
    }
    const from = previous === undefined ? 0 : Math.min(previous, source.length);
    if (source.length <= from) {
      current.entries.set(key, { source, ranges: [] });
      return [];
    }
    const ranges: MarkdownRevealRange[] = [];
    let index = from;
    while (index < source.length && current.slotsUsed < REPLY_REVEAL_SLOT_COUNT) {
      let end = index;
      for (let count = 0; count < REPLY_REVEAL_RUN_MAX_CODE_POINTS && end < source.length; count += 1) {
        const code = source.codePointAt(end)!;
        end += code > 0xffff ? 2 : 1;
      }
      ranges.push({ start: index, end, slot: current.slotsUsed as MarkdownRevealSlot });
      current.slotsUsed += 1;
      index = end;
    }
    current.entries.set(key, { source, ranges });
    return ranges;
  };

  return { report, commit };
}

function sameMarkdownRanges(
  previous: readonly MarkdownRevealRange[],
  next: readonly MarkdownRevealRange[],
): boolean {
  if (previous === next) return true;
  if (previous.length !== next.length) return false;
  for (let index = 0; index < previous.length; index += 1) {
    const left = previous[index]!;
    const right = next[index]!;
    if (left.start !== right.start || left.end !== right.end || left.slot !== right.slot) return false;
  }
  return true;
}

export function ReplyStreamMarkdown({
  source,
  streamKey,
  active,
  settled = false,
  workspaceDir,
  onOpenFile,
  allocator,
  scheduler = webuiReplyFrameScheduler,
}: {
  readonly source: string;
  readonly streamKey: string;
  readonly active: boolean;
  readonly settled?: boolean;
  readonly workspaceDir?: string;
  readonly onOpenFile?: (reference: MarkdownFileReference) => void;
  readonly allocator: ReplyRevealAllocator;
  readonly scheduler?: ReplyFrameScheduler;
}): ReactElement {
  const windowRef = useRef<MarkdownWindowState | undefined>(undefined);
  const seenKeysRef = useRef<Set<string> | undefined>(undefined);
  const reportRef = useRef<{ readonly key: string; readonly text: string; readonly active: boolean } | undefined>(undefined);
  const sliceAttemptsRef = useRef<{ readonly source: string; attempts: number }>({ source: "", attempts: 0 });
  const [ranges, setRanges] = useState<readonly MarkdownRevealRange[]>([]);
  const [sliceTick, setSliceTick] = useState(0);
  const reducedMotion = scheduler.prefersReducedMotion?.() === true;
  const revealActive = active && !settled && !reducedMotion;

  const nextWindow = useMemo(() => {
    const budgetMs = source.length > 4096 || source.includes("```") ? 2.5 : 1;
    const budget = { now: scheduler.now, deadline: scheduler.now() + budgetMs };
    return updateMarkdownWindow(windowRef.current, source, {
      ...(workspaceDir !== undefined ? { workspaceDir } : {}),
      ...(ranges.length > 0 ? { revealRuns: ranges } : {}),
      budget,
    });
  }, [source, workspaceDir, ranges, sliceTick, scheduler]);

  // The previous window is only read while computing the next one; committing
  // it in a layout effect keeps render free of ref writes.
  useLayoutEffect(() => {
    windowRef.current = nextWindow;
  }, [nextWindow]);

  const blocks: readonly MarkdownBlock[] = useMemo(() => {
    const rawBlocks = markdownWindowBlocks(nextWindow);
    if (!revealActive) return rawBlocks;
    const seen = seenKeysRef.current;
    // First render only seeds the seen set: existing blocks are not replayed.
    if (!seen || seen.size === 0) return rawBlocks;
    return rawBlocks.map((block, index) =>
      seen.has(markdownBlockKey(block, index)) ? block : { ...block, enter: true });
  }, [nextWindow, revealActive]);

  useEffect(() => {
    const seen = seenKeysRef.current ?? (seenKeysRef.current = new Set<string>());
    const rawBlocks = markdownWindowBlocks(nextWindow);
    for (let index = 0; index < rawBlocks.length; index += 1) {
      seen.add(markdownBlockKey(rawBlocks[index]!, index));
    }
  }, [nextWindow]);

  useLayoutEffect(() => {
    const previous = reportRef.current;
    if (previous && previous.key === streamKey && previous.text === source && previous.active === revealActive) return;
    reportRef.current = { key: streamKey, text: source, active: revealActive };
    const next = allocator.report(streamKey, source, revealActive);
    setRanges((current) => (sameMarkdownRanges(current, next) ? current : next));
  });

  useEffect(() => {
    if (!active || !nextWindow.dirty || nextWindow.overWindow) return undefined;
    if (sliceAttemptsRef.current.source !== source) {
      sliceAttemptsRef.current = { source, attempts: 0 };
    }
    if (sliceAttemptsRef.current.attempts >= REPLY_MARKDOWN_SLICE_ATTEMPTS) return undefined;
    sliceAttemptsRef.current.attempts += 1;
    return scheduler.requestFrame(() => {
      setSliceTick((value) => value + 1);
    });
  }, [active, nextWindow, scheduler, source]);

  return <MarkdownDocument blocks={blocks} onOpenFile={onOpenFile} workspaceDir={workspaceDir} />;
}

/** Renders text split by the reveal ranges of one budgeted commit. */
export function ReplyRevealSpans({
  text,
  ranges,
}: {
  readonly text: string;
  readonly ranges: readonly MarkdownRevealRange[];
}): ReactElement {
  if (ranges.length === 0) return <>{text}</>;
  const out: ReactElement[] = [];
  let cursor = 0;
  for (const range of ranges) {
    if (range.start > cursor) out.push(<span key={`t-${cursor}`}>{text.slice(cursor, range.start)}</span>);
    out.push(
      <span key={`r-${range.start}`} data-webui-reply-run="true" data-webui-reply-reveal={range.slot}>
        {text.slice(range.start, range.end)}
      </span>,
    );
    cursor = range.end;
  }
  if (cursor < text.length) out.push(<span key={`t-${cursor}`}>{text.slice(cursor)}</span>);
  return <>{out}</>;
}

/** Plain streaming text (tool labels, inputs, results) uses the same budget. */
export function ReplyRevealText({
  allocator,
  textKey,
  text,
  active,
  settledOnMount = false,
}: {
  readonly allocator?: ReplyRevealAllocator;
  readonly textKey: string;
  readonly text: string;
  readonly active?: boolean;
  readonly settledOnMount?: boolean;
}): ReactElement {
  const [ranges, setRanges] = useState<readonly MarkdownRevealRange[]>([]);
  const reportRef = useRef<{ readonly key: string; readonly text: string; readonly active: boolean } | undefined>(undefined);
  const activeNow = active === true;

  useLayoutEffect(() => {
    if (!allocator) return;
    const previous = reportRef.current;
    if (previous && previous.key === textKey && previous.text === text && previous.active === activeNow) return;
    reportRef.current = { key: textKey, text, active: activeNow };
    const next = allocator.report(textKey, text, activeNow, { settledOnMount });
    setRanges((current) => (sameMarkdownRanges(current, next) ? current : next));
  });

  return <ReplyRevealSpans text={text} ranges={ranges} />;
}
