import type { Token } from "marked";
import type {
  MarkdownBlock,
  MarkdownTableAlign,
  MarkdownTableCell,
} from "../contracts/markdown.js";
import { isMarkdownMermaidFence } from "../contracts/markdown.js";
import {
  highlightMarkdownCodeFence,
  highlightMarkdownCodeFenceInSlices,
  markdownCodeFenceGutter,
  markdownCodeFenceLanguage,
} from "./code-fence.js";
import {
  buildInlineNodes,
  lexMarkdownInline,
  textNodeWithReveal,
  tokenOffsetsInContainer,
  type MarkdownInlineOptions,
} from "./inline-rules.js";
import { renderMarkdownMathHtml } from "./math.js";

interface BlockTokenFields {
  readonly text?: string;
  readonly raw?: string;
  readonly lang?: string;
  readonly depth?: number;
  readonly ordered?: boolean;
  readonly tokens?: Token[];
  readonly items?: Array<{ readonly raw?: string; readonly tokens?: Token[] }>;
  readonly header?: Array<{ readonly text?: string; readonly tokens?: Token[]; readonly align?: MarkdownTableAlign | null }>;
  readonly rows?: Array<Array<{ readonly text?: string; readonly tokens?: Token[]; readonly align?: MarkdownTableAlign | null }>>;
  readonly align?: Array<MarkdownTableAlign | null>;
}

function blockTokenFields(token: Token): BlockTokenFields {
  return token as Token & BlockTokenFields;
}

function offsetField(options: MarkdownInlineOptions, offset: number): { readonly offset?: number } {
  return options.trackOffsets ? { offset } : {};
}

function budgetExhausted(options: MarkdownInlineOptions): boolean {
  const budget = options.budget;
  return budget !== undefined && budget.now() >= budget.deadline;
}

/** Builds the block list for a Markdown token sequence. */
export function buildMarkdownBlocks(
  tokens: readonly Token[] | undefined,
  options: MarkdownInlineOptions,
  rawContainer?: string,
  baseOffset = 0,
): MarkdownBlock[] {
  const starts = tokenOffsetsInContainer(tokens, rawContainer);
  const blocks: MarkdownBlock[] = [];
  const list = tokens ?? [];
  for (let index = 0; index < list.length; index += 1) {
    const token = list[index]!;
    const fields = blockTokenFields(token);
    const raw = typeof token.raw === "string" ? token.raw : "";
    const tokenStart = baseOffset + (starts[index] ?? 0);
    if (budgetExhausted(options)) {
      const remaining = rawContainer !== undefined ? rawContainer.slice(starts[index] ?? 0) : raw;
      if (options.work) options.work.truncated = true;
      blocks.push({ type: "plain-text", raw: remaining, text: remaining, ...offsetField(options, tokenStart) });
      break;
    }
    if (token.type === "paragraph") {
      blocks.push({
        type: "paragraph",
        raw,
        ...offsetField(options, tokenStart),
        content: buildInlineNodes(fields.tokens, options, true, raw, tokenStart),
      });
      continue;
    }
    if (token.type === "heading") {
      const depth = typeof fields.depth === "number" ? fields.depth : 1;
      blocks.push({
        type: "heading",
        raw,
        depth,
        ...offsetField(options, tokenStart),
        content: buildInlineNodes(fields.tokens, options, true, raw, tokenStart),
      });
      continue;
    }
    if (token.type === "code" && fields.lang?.toLowerCase() === "math") {
      const tex = fields.text ?? "";
      const html = renderMarkdownMathHtml(tex, true);
      blocks.push({
        type: "math",
        raw,
        tex,
        ...offsetField(options, tokenStart),
        ...(html !== undefined ? { html } : {}),
      });
      continue;
    }
    if (token.type === "code" && isMarkdownMermaidFence(markdownCodeFenceLanguage(fields.lang))) {
      blocks.push({
        type: "mermaid",
        raw,
        text: fields.text ?? "",
        ...offsetField(options, tokenStart),
        ...(fields.lang !== undefined ? { lang: fields.lang } : {}),
      });
      continue;
    }
    if (token.type === "code") {
      const text = fields.text ?? "";
      const language = markdownCodeFenceLanguage(fields.lang);
      let highlighted: string | undefined;
      let highlightPending = false;
      if (language !== undefined) {
        if (options.budget === undefined) {
          // Static/history parses keep the exact whole-block hljs output.
          highlighted = highlightMarkdownCodeFence(text, language);
        } else {
          // Live slices highlight in line batches from the line cache: the
          // growing fence reuses completed lines, and an exhausted deadline
          // leaves the rest as plain text for a later slice instead of
          // blocking this frame. The settled static render above replaces the
          // live model with the whole-block result.
          const sliced = highlightMarkdownCodeFenceInSlices(text, language, options.budget);
          highlighted = sliced.html;
          if (sliced.pending) {
            highlightPending = true;
            if (options.work) options.work.highlightPending = true;
          }
        }
      }
      const gutter = markdownCodeFenceGutter(text);
      let contentStart = raw ? raw.indexOf(text) : 0;
      if (contentStart < 0) contentStart = 0;
      const revealed = text ? textNodeWithReveal(text, text, tokenStart + contentStart, options.reveal) : undefined;
      blocks.push({
        type: "code",
        raw,
        text,
        ...offsetField(options, tokenStart),
        ...(fields.lang !== undefined ? { lang: fields.lang } : {}),
        ...(language !== undefined ? { language } : {}),
        ...(highlighted !== undefined ? { highlightedHtml: highlighted } : {}),
        ...(highlightPending ? { highlightPending: true } : {}),
        gutter,
        ...(revealed?.runs ? { runs: revealed.runs } : {}),
      });
      continue;
    }
    if (token.type === "table") {
      const headerCells = fields.header ?? [];
      const rowCells = fields.rows ?? [];
      const rawTable = raw;
      let cellCursor = 0;
      const locateCell = (cell: { readonly text?: string }): { readonly offset: number; readonly container: string } => {
        const text = cell.text ?? "";
        let found = rawTable.indexOf(text, cellCursor);
        if (found < 0) found = rawTable.indexOf(text);
        if (found >= 0) cellCursor = found + text.length;
        return { offset: found >= 0 ? tokenStart + found : tokenStart, container: text };
      };
      const cellModel = (
        cell: { readonly text?: string; readonly tokens?: Token[]; readonly align?: MarkdownTableAlign | null },
        columnIndex: number,
      ): MarkdownTableCell => {
        const align = cell.align ?? fields.align?.[columnIndex] ?? undefined;
        const located = locateCell(cell);
        return {
          ...(align ? { align } : {}),
          content: buildInlineNodes(cell.tokens, options, true, located.container, located.offset),
        };
      };
      blocks.push({
        type: "table",
        raw,
        ...offsetField(options, tokenStart),
        ...(fields.align ? { align: fields.align.map((value) => value ?? undefined) } : {}),
        header: headerCells.map((cell, columnIndex) => cellModel(cell, columnIndex)),
        rows: rowCells.map((row) => row.map((cell, columnIndex) => cellModel(cell, columnIndex))),
      });
      continue;
    }
    if (token.type === "blockquote") {
      blocks.push({
        type: "blockquote",
        raw,
        ...offsetField(options, tokenStart),
        blocks: buildMarkdownBlocks(fields.tokens, options, raw, tokenStart),
      });
      continue;
    }
    if (token.type === "list") {
      const items = fields.items ?? [];
      let itemCursor = 0;
      const modelItems = items.map((item) => {
        const itemRaw = item.raw ?? "";
        let itemLocalStart = itemCursor;
        if (itemRaw) {
          const found = raw.indexOf(itemRaw, itemCursor);
          if (found >= 0) {
            itemLocalStart = found;
            itemCursor = found + itemRaw.length;
          } else {
            itemCursor += itemRaw.length;
          }
        }
        const itemStart = tokenStart + itemLocalStart;
        return {
          raw: itemRaw,
          blocks: buildMarkdownBlocks(item.tokens, options, itemRaw, itemStart),
        };
      });
      blocks.push({
        type: "list",
        raw,
        ...offsetField(options, tokenStart),
        ordered: fields.ordered === true,
        items: modelItems,
      });
      continue;
    }
    if (token.type === "hr") {
      blocks.push({ type: "hr", raw, ...offsetField(options, tokenStart) });
      continue;
    }
    if (token.type === "space") {
      blocks.push({ type: "space", raw, ...offsetField(options, tokenStart) });
      continue;
    }
    if (token.type === "text") {
      const text = fields.text ?? "";
      const inlineTokens = fields.tokens ?? lexMarkdownInline(text);
      blocks.push({
        type: "paragraph",
        raw,
        ...offsetField(options, tokenStart),
        content: buildInlineNodes(inlineTokens, options, true, raw || text, tokenStart),
      });
      continue;
    }
    blocks.push({
      type: "fallback",
      raw,
      ...offsetField(options, tokenStart),
      text: typeof fields.text === "string" ? fields.text : raw,
    });
  }
  return blocks;
}

