import type { Token } from "marked";
import type {
  MarkdownBlock,
  MarkdownInlineNode,
  MarkdownRevealRange,
} from "../contracts/markdown.js";
import { lexMarkdownDocument } from "./inline-rules.js";
import {
  parseMarkdownDocument,
  parseMarkdownDocumentWithWork,
  type ParseMarkdownDocumentOptions,
} from "./parse-document.js";

/** The default tail budget before an unfinished block degrades to plain text. */
export const DEFAULT_MARKDOWN_WINDOW_MAX_LENGTH = 16_384;

export interface MarkdownWindowState {
  /** The full source the state was computed from. */
  readonly source: string;
  /** Raw source prefix already frozen at complete top-level block boundaries. */
  readonly frozenPrefix: string;
  readonly frozenBlocks: readonly MarkdownBlock[];
  /** Link reference definitions carried by the frozen prefix, for tail parsing. */
  readonly referencePrelude: string;
  /** Unfrozen source after `frozenPrefix`. */
  readonly tail: string;
  readonly tailBlocks: readonly MarkdownBlock[];
  /** True when the tail exceeded the window and was rendered as plain text. */
  readonly tailPlainText: boolean;
  /** True only when the tail is over the window limit; budget slices can recover. */
  readonly overWindow: boolean;
  /** True when tail blocks exist but a slice left highlighting or structure pending. */
  readonly pendingUpgrade: boolean;
  /** True while the tail still needs structural parsing or upgrading. */
  readonly dirty: boolean;
}

export interface MarkdownWindowOptions {
  readonly workspaceDir?: string;
  /** Pending reveal ranges addressed in the full source. */
  readonly revealRuns?: readonly MarkdownRevealRange[];
  readonly maxTailLength?: number;
  /** Injected clock and deadline for this slice; absent means unbounded. */
  readonly budget?: ParseMarkdownDocumentOptions["budget"];
}

interface RawTokenSpan {
  readonly start: number;
  readonly end: number;
  readonly type: string;
  readonly raw: string;
}

/** The initial empty window state. */
export function emptyMarkdownWindowState(): MarkdownWindowState {
  return {
    source: "",
    frozenPrefix: "",
    frozenBlocks: [],
    referencePrelude: "",
    tail: "",
    tailBlocks: [],
    tailPlainText: false,
    overWindow: false,
    pendingUpgrade: false,
    dirty: false,
  };
}

/** All blocks a window state renders: frozen blocks followed by the tail. */
export function markdownWindowBlocks(state: MarkdownWindowState): readonly MarkdownBlock[] {
  return [...state.frozenBlocks, ...state.tailBlocks];
}

function normalizeReferenceLabel(label: string): string {
  return label.trim().replace(/\s+/gu, " ").toLowerCase();
}

const REFERENCE_DEFINITION = /^ {0,3}\[([^\]\n]+)\]:[^\n]*(?:\n[ \t]+[^\n]*)*/gmu;

function definitionsInSource(raw: string): Set<string> {
  const labels = new Set<string>();
  for (const match of raw.matchAll(REFERENCE_DEFINITION)) {
    const label = match[1];
    if (label !== undefined) labels.add(normalizeReferenceLabel(label));
  }
  return labels;
}

function referenceUsageLabels(raw: string): Set<string> {
  const labels = new Set<string>();
  for (const match of raw.matchAll(/\[[^\]\n]*\]\[([^\]\n]+)\]/gu)) {
    if (match[1]) labels.add(normalizeReferenceLabel(match[1]));
  }
  for (const match of raw.matchAll(/\[([^\]\n]+)\]\[\]/gu)) {
    if (match[1]) labels.add(normalizeReferenceLabel(match[1]));
  }
  for (const match of raw.matchAll(/\[([^\]\n]+)\](?![([:])/gu)) {
    if (match[1]) labels.add(normalizeReferenceLabel(match[1]));
  }
  return labels;
}

function extractReferencePrelude(raw: string): string {
  const definitions = new Map<string, string>();
  for (const match of raw.matchAll(REFERENCE_DEFINITION)) {
    const label = match[1];
    if (label === undefined) continue;
    const key = normalizeReferenceLabel(label);
    if (!definitions.has(key)) definitions.set(key, match[0]);
  }
  return [...definitions.values()].join("\n");
}

function rawTokenSpans(raw: string): RawTokenSpan[] | undefined {
  let tokens: Token[];
  try {
    tokens = lexMarkdownDocument(raw);
  } catch {
    return undefined;
  }
  const spans: RawTokenSpan[] = [];
  let cursor = 0;
  for (const token of tokens) {
    const tokenRaw = typeof token.raw === "string" ? token.raw : "";
    if (!raw.startsWith(tokenRaw, cursor)) return undefined;
    spans.push({ start: cursor, end: cursor + tokenRaw.length, type: token.type, raw: tokenRaw });
    cursor += tokenRaw.length;
  }
  return cursor === raw.length ? spans : undefined;
}

function hasClosedFence(raw: string): boolean {
  const lines = raw.endsWith("\n") ? raw.split("\n").slice(0, -1) : raw.split("\n");
  if (lines.length < 2) return false;
  const opening = lines[0]?.match(/^ {0,3}(`{3,}|~{3,})/u);
  if (!opening?.[1]) return false;
  const fence = opening[1];
  const closingLine = lines.at(-1) ?? "";
  const closing = new RegExp(`^ {0,3}${fence[0]}{${fence.length},}[ \\t]*$`, "u");
  return closing.test(closingLine);
}

function tokenComplete(spans: readonly RawTokenSpan[], index: number): boolean {
  const span = spans[index];
  if (!span) return false;
  const isLast = index === spans.length - 1;
  if (span.type === "space") return !isLast;
  if (!isLast) {
    if (span.type === "list") {
      return spans.slice(index + 1).some((later) => later.type !== "space");
    }
    return true;
  }
  if (span.type === "heading" || span.type === "hr") return span.raw.endsWith("\n");
  if (span.type === "code") return hasClosedFence(span.raw) && span.raw.endsWith("\n");
  return false;
}

function safeCutOffset(
  spans: readonly RawTokenSpan[],
  budget: ParseMarkdownDocumentOptions["budget"],
): number {
  let cutIndex = -1;
  for (let index = 0; index < spans.length; index += 1) {
    if (budget && budget.now() >= budget.deadline) break;
    if (!tokenComplete(spans, index)) break;
    cutIndex = index;
  }
  return cutIndex >= 0 ? spans[cutIndex]!.end : 0;
}

function findEarliestUsageTokenStart(raw: string, labels: ReadonlySet<string>): number | undefined {
  if (labels.size === 0) return undefined;
  const spans = rawTokenSpans(raw);
  if (!spans) return raw.length > 0 ? 0 : undefined;
  for (const span of spans) {
    const used = referenceUsageLabels(span.raw);
    for (const label of used) {
      if (labels.has(label)) return span.start;
    }
  }
  return undefined;
}

function parseWithReferencePrelude(
  tail: string,
  referencePrelude: string,
  options: ParseMarkdownDocumentOptions,
  baseOffset: number,
): ReturnType<typeof parseMarkdownDocumentWithWork> {
  if (!referencePrelude) {
    return parseMarkdownDocumentWithWork(tail, { ...options, baseOffset });
  }
  const prefix = referencePrelude.endsWith("\n\n") ? referencePrelude : `${referencePrelude}\n\n`;
  const preludeBlocks = parseMarkdownDocument(prefix, { workspaceDir: options.workspaceDir }).blocks.length;
  const offset = prefix.length;
  const shiftedReveal = options.revealRuns?.map((range) => ({
    start: range.start + offset,
    end: range.end + offset,
    slot: range.slot,
  }));
  const parsed = parseMarkdownDocumentWithWork(`${prefix}${tail}`, {
    ...options,
    ...(shiftedReveal !== undefined ? { revealRuns: shiftedReveal } : {}),
    // The prelude sits before the tail; shift the combined offsets back so
    // every returned block keeps its offset in the full document source.
    baseOffset: baseOffset - offset,
  });
  return {
    model: { source: tail, blocks: parsed.model.blocks.slice(preludeBlocks) },
    work: parsed.work,
  };
}

function stripRevealFromInlineNodes(nodes: readonly MarkdownInlineNode[]): MarkdownInlineNode[] {
  return nodes.map((node): MarkdownInlineNode => {
    if (node.type === "text") {
      return node.runs ? { type: "text", text: node.text } : node;
    }
    if (node.type === "strong" || node.type === "em") {
      return { ...node, children: stripRevealFromInlineNodes(node.children) };
    }
    if (node.type === "code") {
      const { runs: _runs, reveal: _reveal, ...rest } = node;
      return rest;
    }
    if (node.type === "link") {
      const { reveal: _reveal, ...rest } = node;
      return { ...rest, children: stripRevealFromInlineNodes(node.children) };
    }
    if (node.type === "file-literal") {
      const { reveal: _reveal, ...rest } = node;
      return rest;
    }
    return node;
  });
}

function stripRevealFromBlocks(blocks: readonly MarkdownBlock[]): MarkdownBlock[] {
  return blocks.map((block): MarkdownBlock => {
    if (block.type === "paragraph" || block.type === "heading") {
      return { ...block, content: stripRevealFromInlineNodes(block.content) };
    }
    if (block.type === "code") {
      const { runs: _runs, ...rest } = block;
      return rest;
    }
    if (block.type === "table") {
      const stripCell = (cell: (typeof block.header)[number]) => ({
        ...cell,
        content: stripRevealFromInlineNodes(cell.content),
      });
      return { ...block, header: block.header.map(stripCell), rows: block.rows.map((row) => row.map(stripCell)) };
    }
    if (block.type === "blockquote") {
      return { ...block, blocks: stripRevealFromBlocks(block.blocks) };
    }
    if (block.type === "list") {
      return {
        ...block,
        items: block.items.map((item) => ({ ...item, blocks: stripRevealFromBlocks(item.blocks) })),
      };
    }
    return block;
  });
}

function clampTailRevealRanges(
  ranges: readonly MarkdownRevealRange[] | undefined,
  frozenLength: number,
  tailLength: number,
): readonly MarkdownRevealRange[] | undefined {
  if (!ranges?.length || tailLength === 0) return undefined;
  const shifted = ranges
    .map((range) => ({
      start: Math.max(0, range.start - frozenLength),
      end: Math.min(tailLength, range.end - frozenLength),
      slot: range.slot,
    }))
    .filter((range) => range.end > range.start);
  return shifted.length > 0 ? shifted : undefined;
}

/**
 * Advances the bounded parsing window for one source update.
 *
 * The frozen prefix stays a concatenation of complete top-level blocks; only
 * the tail is parsed, and a tail over the size budget degrades to one plain
 * text block until later updates let it freeze structurally. When a parse
 * budget is supplied, one call stops at that budget, shows whatever it could
 * not finish as final text, and reports `dirty` so the caller can slice again.
 */
export function updateMarkdownWindow(
  previous: MarkdownWindowState | undefined,
  source: string,
  options: MarkdownWindowOptions = {},
): MarkdownWindowState {
  const maxTailLength = options.maxTailLength ?? DEFAULT_MARKDOWN_WINDOW_MAX_LENGTH;
  const budget = options.budget;
  const overBudget = (): boolean => budget !== undefined && budget.now() >= budget.deadline;
  const reusePrevious = previous !== undefined && source.startsWith(previous.frozenPrefix);
  let frozenPrefix = reusePrevious ? previous.frozenPrefix : "";
  let frozenBlocks: readonly MarkdownBlock[] = reusePrevious ? previous.frozenBlocks : [];
  let referencePrelude = reusePrevious ? previous.referencePrelude : extractReferencePrelude(frozenPrefix);
  const baseParseOptions = {
    ...(options.workspaceDir !== undefined ? { workspaceDir: options.workspaceDir } : {}),
    ...(budget !== undefined ? { budget } : {}),
    trackOffsets: true,
  } satisfies ParseMarkdownDocumentOptions;
  // Frozen blocks are an invariant of the window: they are always complete
  // top-level blocks, never a budget-degraded plain-text placeholder. Parsing
  // them without a budget keeps that invariant even when a link reference
  // definition unfreezes a block after the frame budget is spent.
  const frozenParseOptions = {
    ...(options.workspaceDir !== undefined ? { workspaceDir: options.workspaceDir } : {}),
    trackOffsets: true,
  } satisfies ParseMarkdownDocumentOptions;

  // A link reference definition arriving later can resolve an unresolved
  // reference in a frozen block: unfreeze that block back into the window.
  for (let guard = 0; guard < 4; guard += 1) {
    const fullTail = source.slice(frozenPrefix.length);
    const tailDefinitions = definitionsInSource(fullTail);
    if (tailDefinitions.size === 0) break;
    const affected = findEarliestUsageTokenStart(frozenPrefix, tailDefinitions);
    if (affected === undefined || affected >= frozenPrefix.length) break;
    frozenPrefix = frozenPrefix.slice(0, affected);
    frozenBlocks = parseMarkdownDocument(frozenPrefix, frozenParseOptions).blocks;
    referencePrelude = extractReferencePrelude(frozenPrefix);
  }

  const tailBeforeCut = source.slice(frozenPrefix.length);
  let cut = 0;
  if (!overBudget()) {
    const spans = rawTokenSpans(tailBeforeCut);
    cut = spans ? safeCutOffset(spans, budget) : 0;
  }
  if (cut > 0) {
    const segment = tailBeforeCut.slice(0, cut);
    const remaining = tailBeforeCut.slice(cut);
    const remainingDefinitions = definitionsInSource(remaining);
    if (remainingDefinitions.size > 0) {
      const affectedInSegment = findEarliestUsageTokenStart(segment, remainingDefinitions);
      if (affectedInSegment !== undefined) {
        cut = affectedInSegment;
      } else {
        const affectedInFrozen = findEarliestUsageTokenStart(frozenPrefix, remainingDefinitions);
        if (affectedInFrozen !== undefined) {
          frozenPrefix = frozenPrefix.slice(0, affectedInFrozen);
          frozenBlocks = parseMarkdownDocument(frozenPrefix, frozenParseOptions).blocks;
          referencePrelude = extractReferencePrelude(frozenPrefix);
          cut = 0;
        }
      }
    }
  }
  if (cut > 0) {
    const segment = source.slice(frozenPrefix.length, frozenPrefix.length + cut);
    const parsedSegment = parseWithReferencePrelude(
      segment,
      referencePrelude,
      baseParseOptions,
      frozenPrefix.length,
    );
    if (parsedSegment.work.truncated || parsedSegment.work.highlightPending) {
      // The slice could not finish this block's structure or highlight yet;
      // keep it in the tail so a later slice can upgrade and freeze it.
      cut = 0;
    } else {
      const segmentBlocks = stripRevealFromBlocks(parsedSegment.model.blocks);
      frozenBlocks = [...frozenBlocks, ...segmentBlocks];
      frozenPrefix += segment;
      referencePrelude = extractReferencePrelude(frozenPrefix);
    }
  }

  const tail = source.slice(frozenPrefix.length);
  const reveal = clampTailRevealRanges(options.revealRuns, frozenPrefix.length, tail.length);
  let tailBlocks: readonly MarkdownBlock[];
  let tailPlainText = false;
  let overWindow = false;
  let pendingUpgrade = false;
  if (tail.length === 0) {
    tailBlocks = [];
  } else if (tail.length > maxTailLength) {
    tailBlocks = [{ type: "plain-text", raw: tail, text: tail, offset: frozenPrefix.length }];
    tailPlainText = true;
    overWindow = true;
  } else if (overBudget()) {
    // New text still lands this frame, as finalized plain text; the next slice
    // upgrades its structure and highlighting without delaying the characters.
    tailBlocks = [{ type: "plain-text", raw: tail, text: tail, offset: frozenPrefix.length }];
    tailPlainText = true;
  } else {
    const parsedTail = parseWithReferencePrelude(
      tail,
      referencePrelude,
      { ...baseParseOptions, ...(reveal !== undefined ? { revealRuns: reveal } : {}) },
      frozenPrefix.length,
    );
    tailBlocks = parsedTail.model.blocks;
    if (parsedTail.work.truncated || parsedTail.work.highlightPending) {
      pendingUpgrade = true;
    }
  }
  const dirty = tailPlainText || pendingUpgrade;
  return {
    source,
    frozenPrefix,
    frozenBlocks,
    referencePrelude,
    tail,
    tailBlocks,
    tailPlainText,
    overWindow,
    pendingUpgrade,
    dirty,
  };
}
