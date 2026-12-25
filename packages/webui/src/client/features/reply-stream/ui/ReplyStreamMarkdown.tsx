import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactElement } from "react";
import type { ReplyFrameScheduler } from "../contracts/reply-stream.js";
import {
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
import { MarkdownDocument, MarkdownStreamingText } from "../../markdown/ui/MarkdownDocument.public.js";
import { webuiReplyFrameScheduler } from "../../../bindings/browser-effects.js";

/** How many automatic continuation frames one source may request. */
const REPLY_MARKDOWN_SLICE_ATTEMPTS = 8;

// Only committed mounts count. A disclosure reopening is not new content.
export type ShownReplySurfaces = Set<string>;

interface LiveRange extends MarkdownRevealRange {
  readonly expires: number;
}

const graphemes = new Intl.Segmenter(undefined, { granularity: "grapheme" });
const MAX_LIVE_RANGES = 48;
const MAX_REVEAL_TAIL = 96;
const REVEAL_SLOTS = 4;

export function projectReplyReveal(
  previous: string,
  source: string,
  ranges: readonly LiveRange[],
  now: number,
): readonly LiveRange[] {
  // Corrections and truncations replace the baseline without replaying it.
  if (!source.startsWith(previous)) return [];
  const live = ranges.filter((range) => range.expires > now);
  if (source.length === previous.length) return live;

  // Bound segmentation work even for a large paste. The leading overflow
  // settles immediately so the visible frontier always advances in order.
  const delta = source.slice(previous.length);
  const cut = delta.length - MAX_REVEAL_TAIL;
  const first = cut > 0 ? graphemes.segment(delta).containing(cut) : undefined;
  const start = first ? previous.length + first.index + (first.index < cut ? first.segment.length : 0) : previous.length;
  const offsets = Array.from(graphemes.segment(source.slice(start)), ({ index }) => start + index);
  const count = Math.min(offsets.length, REVEAL_SLOTS);
  for (let i = 0; i < count; i++) {
    const slot = i as MarkdownRevealSlot;
    live.push({
      start: offsets[Math.floor(i * offsets.length / count)]!,
      end: offsets[Math.floor((i + 1) * offsets.length / count)] ?? source.length,
      slot,
      // Mirrors webui-markdown-reveal-glow. CSS owns playback and cleanup;
      // the next input only needs ranges that can still be on screen.
      startedAt: now,
      expires: now + 610 + slot * 50,
    });
  }
  return live.slice(-MAX_LIVE_RANGES);
}

function useReplyReveal(
  shownSurfaces: ShownReplySurfaces | undefined,
  key: string,
  source: string,
  active: boolean,
  scheduler: ReplyFrameScheduler,
  settledOnMount = false,
): readonly LiveRange[] {
  const committed = useRef<{
    shownSurfaces: ShownReplySurfaces | undefined;
    key: string;
    source: string;
    ranges: readonly LiveRange[];
  } | undefined>(undefined);
  const ranges = useMemo(() => {
    if (!shownSurfaces || !active || scheduler.prefersReducedMotion?.()) return [];
    const last = committed.current;
    const sameSurface = last?.shownSurfaces === shownSurfaces && last.key === key;
    if (!sameSurface && (settledOnMount || shownSurfaces.has(key))) return [];
    return projectReplyReveal(sameSurface ? last.source : "", source, sameSurface ? last.ranges : [], scheduler.now());
  }, [shownSurfaces, key, source, active, scheduler, settledOnMount]);
  useLayoutEffect(() => {
    shownSurfaces?.add(key);
    committed.current = { shownSurfaces, key, source, ranges };
  }, [shownSurfaces, key, source, ranges]);
  return ranges;
}

export function ReplyStreamMarkdown({
  source,
  streamKey,
  active,
  settled = false,
  workspaceDir,
  onOpenFile,
  shownSurfaces,
  scheduler = webuiReplyFrameScheduler,
}: {
  readonly source: string;
  readonly streamKey: string;
  readonly active: boolean;
  readonly settled?: boolean;
  readonly workspaceDir?: string;
  readonly onOpenFile?: (reference: MarkdownFileReference) => void;
  readonly shownSurfaces: ShownReplySurfaces;
  readonly scheduler?: ReplyFrameScheduler;
}): ReactElement {
  const windowRef = useRef<MarkdownWindowState | undefined>(undefined);
  const sliceAttemptsRef = useRef<{ readonly source: string; attempts: number }>({ source: "", attempts: 0 });
  const [sliceTick, setSliceTick] = useState(0);
  const pending = useReplyReveal(shownSurfaces, streamKey, source, active && !settled, scheduler);
  // A pause after a fence must still restore syntax highlighting. Retire only
  // the batch that actually finished, never a newer append.
  const [finished, setFinished] = useState<readonly LiveRange[]>();
  const ranges = pending === finished ? undefined : pending;

  const nextWindow = useMemo(() => {
    const budgetMs = source.length > 4096 || source.includes("```") ? 2.5 : 1;
    const budget = { now: scheduler.now, deadline: scheduler.now() + budgetMs };
    return updateMarkdownWindow(windowRef.current, source, {
      ...(workspaceDir !== undefined ? { workspaceDir } : {}),
      ...(ranges?.length ? { revealRuns: ranges } : {}),
      budget,
    });
  }, [source, workspaceDir, ranges, sliceTick, scheduler]);

  // The previous window is only read while computing the next one; committing
  // it in a layout effect keeps render free of ref writes.
  useLayoutEffect(() => {
    windowRef.current = nextWindow;
  }, [nextWindow]);

  const blocks: readonly MarkdownBlock[] = useMemo(() => markdownWindowBlocks(nextWindow), [nextWindow]);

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

  const restoreHighlight = ranges?.length && nextWindow.tailBlocks.some((block) => block.type === "code" && block.runs)
    ? () => setFinished(pending)
    : undefined;
  return <MarkdownDocument blocks={blocks} onOpenFile={onOpenFile} workspaceDir={workspaceDir} onRevealComplete={restoreHighlight} />;
}

/** Plain streaming text (tool labels, inputs, results) uses the same budget. */
export function ReplyRevealText({
  shownSurfaces,
  textKey,
  text,
  active,
  settledOnMount = false,
}: {
  readonly shownSurfaces?: ShownReplySurfaces;
  readonly textKey: string;
  readonly text: string;
  readonly active?: boolean;
  readonly settledOnMount?: boolean;
}): ReactElement {
  const ranges = useReplyReveal(shownSurfaces, textKey, text, active === true, webuiReplyFrameScheduler, settledOnMount);
  return <MarkdownStreamingText text={text} ranges={ranges} />;
}
