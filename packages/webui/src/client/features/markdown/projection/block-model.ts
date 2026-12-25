import type { Token } from "marked";
import type {
  MarkdownBlock,
  MarkdownTableAlign,
  MarkdownTableCell,
} from "../contracts/markdown.js";
import { isMarkdownMermaidFence } from "../contracts/markdown.js";
import {
  highlightMarkdownCodeFence,
  highlightMarkdownCodeFenceWithinBudget,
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

export function plainTextBlock(text: string, start: number, options: MarkdownInlineOptions): MarkdownBlock {
  const { runs } = textNodeWithReveal(text, text, start, options.reveal);
  return { type: "plain-text", raw: text, text, ...offsetField(options, start), ...(runs ? { runs } : {}) };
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
      blocks.push(plainTextBlock(remaining, tokenStart, options));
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
        enter: options.reveal?.some((r) => !r.continued && r.start < tokenStart + raw.length && r.end > tokenStart),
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
        enter: options.reveal?.some((r) => !r.continued && r.start < tokenStart + raw.length && r.end > tokenStart),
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
      // A short body can match the language in the opening fence.
      const bodyStart = /^ {0,3}(?:`{3,}|~{3,})/u.test(raw) ? raw.indexOf("\n") + 1 : 0;
      const contentStart = Math.max(bodyStart, raw.indexOf(text, bodyStart));
      const revealed = textNodeWithReveal(text, text, tokenStart + contentStart, options.reveal);
      let highlighted: string | undefined;
      let highlightPending = false;
      // Active runs render escaped text, so highlighting now would discard
      // the result. The next parse without runs restores the whole fence.
      if (language !== undefined && !revealed.runs) {
        if (options.budget === undefined) {
          // Static/history parses keep the exact whole-block hljs output.
          highlighted = highlightMarkdownCodeFence(text, language);
        } else {
          // Live slices upgrade a fence only as one whole block so multi-line
          // tokens keep their state; a fence the slice cannot afford stays
          // escaped plain text and is reported pending for a later slice.
          const result = highlightMarkdownCodeFenceWithinBudget(text, language, options.budget);
          highlighted = result.html;
          if (result.pending) {
            highlightPending = true;
            if (options.work) options.work.highlightPending = true;
          }
        }
      }
      const gutter = markdownCodeFenceGutter(text);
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
        ...(revealed.runs ? { runs: revealed.runs } : {}),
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

