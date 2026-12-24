// Live streaming markdown: bounded incremental window plus the per-frame reveal
// budget (4 runs of at most 24 code points each, staggered 0/10/20/30ms by CSS).
// Anything beyond the budget is committed to the same render without a marker.
import { useEffect, useMemo, useRef, type ReactElement } from "react";
import type { MarkdownBlock, MarkdownRevealRange, MarkdownRevealSlot } from "../../markdown/contracts/markdown.js";
import type { MarkdownFileReference } from "../../markdown/contracts/file-reference.js";
import { markdownWindowBlocks, updateMarkdownWindow, type MarkdownWindowState } from "../../markdown/projection/incremental-window.public.js";
import { MarkdownDocument } from "../../markdown/ui/MarkdownDocument.public.js";

export interface ReplyRevealAllocator {
  readonly begin: () => void;
  readonly runsFor: (key: string, source: string, active: boolean) => readonly MarkdownRevealRange[];
  readonly commit: () => void;
}

export function createReplyRevealAllocator(): ReplyRevealAllocator {
  const committed = new Map<string, number>();
  let next = new Map(committed);
  let slotsUsed = 0;
  return {
    begin: () => { next = new Map(committed); slotsUsed = 0; },
    runsFor: (key, source, active) => {
      const previous = committed.get(key);
      next.set(key, source.length);
      if (!active) return [];
      const from = previous === undefined ? 0 : Math.min(previous, source.length);
      if (source.length <= from) return [];
      const ranges: MarkdownRevealRange[] = [];
      let index = from;
      while (index < source.length && slotsUsed < 4) {
        let end = index;
        for (let count = 0; count < 24 && end < source.length; count += 1) {
          const code = source.codePointAt(end)!;
          end += code > 0xffff ? 2 : 1;
        }
        ranges.push({ start: index, end, slot: slotsUsed as MarkdownRevealSlot });
        slotsUsed += 1;
        index = end;
      }
      return ranges;
    },
    commit: () => { committed.clear(); for (const [key, length] of next) committed.set(key, length); },
  };
}

export function ReplyStreamMarkdown({ source, streamKey, active, workspaceDir, onOpenFile, allocator }: {
  readonly source: string;
  readonly streamKey: string;
  readonly active: boolean;
  readonly workspaceDir?: string;
  readonly onOpenFile?: (reference: MarkdownFileReference) => void;
  readonly allocator: ReplyRevealAllocator;
}): ReactElement {
  const ranges = allocator.runsFor(streamKey, source, active);
  const windowRef = useRef<MarkdownWindowState | undefined>(undefined);
  const countRef = useRef(0);
  const blocks: readonly MarkdownBlock[] = useMemo(() => {
    const nextWindow = updateMarkdownWindow(windowRef.current, source, { workspaceDir, revealRuns: ranges });
    windowRef.current = nextWindow;
    const rawBlocks = markdownWindowBlocks(nextWindow);
    const previousCount = countRef.current;
    countRef.current = rawBlocks.length;
    if (!active || previousCount === 0) return rawBlocks;
    return rawBlocks.map((block, index) => index >= previousCount ? { ...block, enter: true } : block);
  }, [source, ranges, workspaceDir, active]);
  useEffect(() => { allocator.commit(); });
  return <MarkdownDocument blocks={blocks} onOpenFile={onOpenFile} workspaceDir={workspaceDir} />;
}

/** Plain streaming text (tool labels, inputs, results) uses the same budget. */
export function ReplyRevealText({ allocator, textKey, text, active }: {
  readonly allocator?: ReplyRevealAllocator;
  readonly textKey: string;
  readonly text: string;
  readonly active?: boolean;
}): ReactElement {
  const ranges = allocator && active ? allocator.runsFor(textKey, text, true) : [];
  if (ranges.length === 0) return <>{text}</>;
  const out: ReactElement[] = [];
  let cursor = 0;
  for (const range of ranges) {
    if (range.start > cursor) out.push(<span key={`t-${cursor}`}>{text.slice(cursor, range.start)}</span>);
    out.push(<span key={`r-${range.start}`} data-webui-reply-run="true" data-webui-reveal={range.slot}>{text.slice(range.start, range.end)}</span>);
    cursor = range.end;
  }
  if (cursor < text.length) out.push(<span key={`t-${cursor}`}>{text.slice(cursor)}</span>);
  return <>{out}</>;
}
