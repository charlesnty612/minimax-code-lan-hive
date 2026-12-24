import type { Token } from "marked";
import type { MarkdownDocumentModel, MarkdownRevealRange } from "../contracts/markdown.js";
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
}

/** Parses Markdown source into the block model shared by static and live renders. */
export function parseMarkdownDocument(
  source: string,
  options: ParseMarkdownDocumentOptions = {},
): MarkdownDocumentModel {
  const normalized = normalizeMarkdownSourceWithMapping(source);
  const reveal = mapMarkdownRevealRanges(options.revealRuns, normalized.mapOffset);
  let tokens: Token[];
  try {
    tokens = lexMarkdownDocument(normalized.source);
  } catch {
    const fallbackTokens = [{ type: "text", raw: source, text: source } as Token];
    return {
      source,
      blocks: buildMarkdownBlocks(
        fallbackTokens,
        { workspaceDir: options.workspaceDir, reveal: options.revealRuns },
        source,
      ),
    };
  }
  return {
    source,
    blocks: buildMarkdownBlocks(
      tokens,
      { workspaceDir: options.workspaceDir, reveal },
      normalized.source,
    ),
  };
}
