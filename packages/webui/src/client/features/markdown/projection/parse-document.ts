import type { Token } from "marked";
import type {
  MarkdownDocumentModel,
  MarkdownParseBudget,
  MarkdownParseWork,
  MarkdownRevealRange,
} from "../contracts/markdown.js";
import { buildMarkdownBlocks } from "./block-model.js";
import {
  lexMarkdownDocument,
  mapMarkdownRevealRanges,
  normalizeMarkdownSourceWithMapping,
} from "./inline-rules.js";

export interface ParseMarkdownDocumentOptions {
  readonly workspaceDir?: string;
  /** Pending streaming reveal ranges, addressed in the raw source. */
  readonly revealRuns?: readonly MarkdownRevealRange[];
  /** Bounds one slice of block building and highlighting. */
  readonly budget?: MarkdownParseBudget;
  /** Receives what the slice left unfinished. */
  readonly work?: MarkdownParseWork;
  /** Attach absolute source offsets to blocks for stable live keys. */
  readonly trackOffsets?: boolean;
  /** Absolute offset of this parse's source inside the full document. */
  readonly baseOffset?: number;
}

export interface ParsedMarkdownDocumentWithWork {
  readonly model: MarkdownDocumentModel;
  readonly work: MarkdownParseWork;
}

/** Parses Markdown source into the block model and reports unfinished work. */
export function parseMarkdownDocumentWithWork(
  source: string,
  options: ParseMarkdownDocumentOptions = {},
): ParsedMarkdownDocumentWithWork {
  const work: MarkdownParseWork = options.work ?? { truncated: false, highlightPending: false };
  const normalized = normalizeMarkdownSourceWithMapping(source);
  const reveal = mapMarkdownRevealRanges(options.revealRuns, normalized.mapOffset);
  const baseOffset = options.baseOffset ?? 0;
  const inlineOptions = {
    ...(options.workspaceDir !== undefined ? { workspaceDir: options.workspaceDir } : {}),
    ...(options.budget !== undefined ? { budget: options.budget } : {}),
    ...(options.trackOffsets === true ? { trackOffsets: true } : {}),
    work,
  };
  let tokens: Token[];
  try {
    tokens = lexMarkdownDocument(normalized.source);
  } catch {
    const fallbackTokens = [{ type: "text", raw: source, text: source } as Token];
    return {
      model: {
        source,
        blocks: buildMarkdownBlocks(
          fallbackTokens,
          { ...inlineOptions, reveal: options.revealRuns },
          source,
          baseOffset,
        ),
      },
      work,
    };
  }
  return {
    model: {
      source,
      blocks: buildMarkdownBlocks(
        tokens,
        { ...inlineOptions, reveal },
        normalized.source,
        baseOffset,
      ),
    },
    work,
  };
}

/** Parses Markdown source into the block model shared by static and live renders. */
export function parseMarkdownDocument(
  source: string,
  options: ParseMarkdownDocumentOptions = {},
): MarkdownDocumentModel {
  return parseMarkdownDocumentWithWork(source, options).model;
}
