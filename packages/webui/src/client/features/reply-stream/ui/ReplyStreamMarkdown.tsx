import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactElement } from "react";
import type { ReplyFrameScheduler } from "../contracts/reply-stream.js";
import {
  type MarkdownBlock,
  type MarkdownRevealRange,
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

const graphemes = new Intl.Segmenter(undefined, { granularity: "grapheme" });
const MAX_LIVE_GLYPHS = 256;
const GLYPH_INTERVAL_MS = 22;
const MAX_LEAD_MS = 420;
const GLOW_MS = 480;

export function projectReplyReveal(
  previous: string,
  source: string,
  ranges: readonly MarkdownRevealRange[],
  now: number,
): readonly MarkdownRevealRange[] {
  if (!source.startsWith(previous)) return [];
  const live = ranges.filter((range) => range.startedAt + GLOW_MS > now);
  if (source === previous) return live;

  // Walk only the active suffix, even if a single packet contains a large dump.
  const delta = source.slice(previous.length);
  const segments = graphemes.segment(delta);
  const added: MarkdownRevealRange[] = [];
  for (let end = delta.length; end > 0 && added.length < MAX_LIVE_GLYPHS;) {
    const start = segments.containing(end - 1)!.index;
    added.push({ start: previous.length + start, end: previous.length + end, startedAt: now });
    end = start;
  }
  // Speed up only glyphs which have not yet appeared. A visible glyph's
  // timestamp must never move, even when Markdown replaces its DOM node.
  const visible = live.filter((range) => range.startedAt <= now);
  const pending = live.slice(visible.length).concat(added.reverse());
  const step = Math.min(GLYPH_INTERVAL_MS, MAX_LEAD_MS / pending.length);
  const first = Math.max(now, (visible.at(-1)?.startedAt ?? -Infinity) + step);
  return visible.concat(pending.map((range, index) => ({
    ...range,
    startedAt: first + index * step,
  }))).slice(-MAX_LIVE_GLYPHS);
}

function useReplyReveal(
  shownSurfaces: ShownReplySurfaces | undefined,
  key: string,
  source: string,
  active: boolean,
  scheduler: ReplyFrameScheduler,
  settledOnMount = false,
): readonly MarkdownRevealRange[] {
  const committed = useRef<{
    shownSurfaces: ShownReplySurfaces | undefined;
    key: string;
    source: string;
    ranges: readonly MarkdownRevealRange[];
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
  const [finished, setFinished] = useState<readonly MarkdownRevealRange[]>();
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
