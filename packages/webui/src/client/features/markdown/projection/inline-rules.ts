import { Lexer, Marked, type Token, type TokenizerExtension } from "marked";
import { parseMarkdownFileReference } from "../contracts/file-reference.js";
import type {
  MarkdownInlineNode,
  MarkdownParseBudget,
  MarkdownParseWork,
  MarkdownRevealRange,
  MarkdownRevealSlot,
  MarkdownTextNode,
  MarkdownTextRun,
} from "../contracts/markdown.js";
import { markdownInlineMediaKind } from "./media.js";
import { createMarkdownMathExtension, renderMarkdownMathHtml } from "./math.js";

// The inline-code path rule: a path may contain directories, but a
// bare filename is a file reference only when its extension is recognized.
const INLINE_FILE_EXTENSIONS = new Set([
  "astro", "bash", "bat", "c", "cc", "cjs", "clj", "cljs", "cljc", "cmd", "cpp", "cs", "css", "cts", "cxx",
  "dart", "elm", "erl", "ex", "exs", "fish", "fs", "fsi", "fsx", "go", "gradle", "groovy", "h", "handlebars",
  "hbs", "hcl", "hh", "hpp", "hrl", "htm", "html", "java", "jl", "js", "json", "jsx", "kt", "kts", "less",
  "lua", "m", "mjs", "mm", "mts", "nim", "php", "pl", "pm", "proto", "ps1", "py", "pyi", "r", "rb", "rs",
  "sass", "scala", "scss", "sh", "sol", "sql", "svelte", "swift", "tf", "thrift", "toml", "ts", "tsx", "vb",
  "vbs", "vue", "xml", "yaml", "yml", "zig", "zsh",
]);
const INLINE_EXTENSIONLESS_FILE_NAMES = new Set([
  "cmakelists.txt", "dockerfile", "gemfile", "jenkinsfile", "makefile", "rakefile",
]);

/** Whether a link destination is safe to render as an anchor. */
export function isSafeMarkdownHref(href: string): boolean {
  const value = href.trim();
  if (value.startsWith("#")) return true;
  if (value.startsWith("//")) return false;
  if (/^(?:https?|mailto):/iu.test(value)) return true;
  return !/^[a-z][a-z\d+.-]*:/iu.test(value);
}

/**
 * The emoji a model writes in front of a file name it links to. The link draws
 * the code glyph, so this is only used to notice that the text already carries
 * the model's own emoji and suppress a second mark.
 */
export function fileReferenceEmoji(extension: string | undefined): string {
  if (extension === "py") return "🐍";
  if (["svg", "png", "jpg", "jpeg", "gif", "webp", "avif"].includes(extension ?? "")) return "🖼️";
  if (["ts", "tsx", "js", "jsx", "mjs", "cjs"].includes(extension ?? "")) return "📘";
  return "📄";
}

/** Parses the file-reference threshold for inline code spans. */
export function parseInlineFileReference(value: string, workspaceDir?: string) {
  const reference = parseMarkdownFileReference(value, workspaceDir);
  if (!reference) return undefined;
  const name = reference.path.split("/").at(-1)?.toLowerCase() ?? "";
  const extension = name.split(".").at(-1) ?? "";
  const hasExtension = /\.[A-Za-z0-9][A-Za-z0-9._-]*$/u.test(name);
  return (hasExtension && (reference.path.includes("/") || INLINE_FILE_EXTENSIONS.has(extension) || markdownInlineMediaKind(name) !== undefined)) || INLINE_EXTENSIONLESS_FILE_NAMES.has(name)
    ? reference
    : undefined;
}

interface NormalizedSourceMapping {
  readonly source: string;
  readonly mapOffset: (rawOffset: number) => number;
}

const FILE_BULLET = /^(\s*(?:[-*+]\s+|\d+[.)]\s+)?[^\n]*?)\[([^\]\n]+)\]\s*\r?\n\s*\(((?:\/[^\r\n()]+)|(?:[A-Za-z]:[\\/][^\r\n()]+))\)[ \t]*(?:[—-][ \t]*([^\r\n]+)|\r?\n\s*[—-]\s*([^\r\n]+))?/gmu;

/** Normalizes a file bullet split across two lines and keeps an offset map. */
export function normalizeMarkdownSourceWithMapping(source: string): NormalizedSourceMapping {
  interface Segment {
    readonly rawStart: number;
    readonly rawEnd: number;
    readonly normStart: number;
    readonly normEnd: number;
  }
  const segments: Segment[] = [];
  let output = "";
  let cursor = 0;
  for (const match of source.matchAll(FILE_BULLET)) {
    const rawStart = match.index ?? 0;
    const rawText = match[0];
    const rawEnd = rawStart + rawText.length;
    const prefix = match[1] ?? "";
    const name = match[2] ?? "";
    const filePath = match[3] ?? "";
    const inlineCaption = match[4];
    const nextLineCaption = match[5];
    const caption = inlineCaption || nextLineCaption ? ` — ${(inlineCaption ?? nextLineCaption)?.trim()}` : "";
    output += source.slice(cursor, rawStart);
    const normStart = output.length;
    output += `${prefix}[${name}](${filePath.trim()})${caption}`;
    const normEnd = output.length;
    segments.push({ rawStart, rawEnd, normStart, normEnd });
    cursor = rawEnd;
  }
  output += source.slice(cursor);
  const mapOffset = (rawOffset: number): number => {
    let delta = 0;
    for (const segment of segments) {
      if (rawOffset <= segment.rawStart) return rawOffset + delta;
      if (rawOffset < segment.rawEnd) {
        const rawLength = segment.rawEnd - segment.rawStart;
        const normLength = segment.normEnd - segment.normStart;
        return rawLength === 0
          ? segment.normStart
          : segment.normStart + Math.round(((rawOffset - segment.rawStart) / rawLength) * normLength);
      }
      delta = segment.normEnd - segment.rawEnd;
    }
    return rawOffset + delta;
  };
  return { source: output, mapOffset };
}

/** Normalizes `[name]\n(path)` bullets into one inline link line. */
export function normalizeMarkdownSource(source: string): string {
  return normalizeMarkdownSourceWithMapping(source).source;
}

/** Maps raw-source reveal ranges into normalized-source offsets. */
export function mapMarkdownRevealRanges(
  ranges: readonly MarkdownRevealRange[] | undefined,
  mapOffset: (offset: number) => number,
): readonly MarkdownRevealRange[] | undefined {
  if (!ranges?.length) return undefined;
  const mapped = ranges
    .map((range) => ({ start: mapOffset(range.start), end: mapOffset(range.end), slot: range.slot }))
    .filter((range) => range.end > range.start);
  return mapped.length > 0 ? mapped : undefined;
}

/** The file-link fallback for literal `[name](/path)` shapes. */
export function createMarkdownFileReferenceExtension(): TokenizerExtension {
  return {
    name: "markdownFileReference",
    level: "inline",
    start(source) {
      const index = source.search(/\[[^\]\n]+\]\((?:\/|[A-Za-z]:[\\/])/u);
      return index >= 0 ? index : undefined;
    },
    tokenizer(source) {
      // Marked invokes every inline extension tokenizer at each position; the
      // `start` hook is only a scanning optimisation. Guard the shape here so
      // ordinary Markdown links (https, relative paths) keep their link token
      // and only the absolute file-link fallback takes this branch.
      const match = source.match(/^\[([^\]\n]+)\]\(((?:\/|[A-Za-z]:[\\/])[^)\n]*)\)/u);
      if (!match) return undefined;
      return { type: "markdownFileReference", raw: match[0], text: match[1], href: match[2] } as Token & {
        readonly text: string;
        readonly href: string;
      };
    },
  };
}

// Each engine owns its marked instance: extensions stay local to markdown
// parsing instead of mutating a process-global tokenizer.
const markdownEngine = new Marked();
markdownEngine.use({
  gfm: true,
  extensions: [createMarkdownMathExtension(), createMarkdownFileReferenceExtension()],
});

/** Lexes a whole Markdown document with the markdown engine's extensions. */
export function lexMarkdownDocument(source: string): Token[] {
  return markdownEngine.lexer(source) as unknown as Token[];
}

/** Re-lexes bare inline text so list and blockquote prose obeys inline rules. */
export function lexMarkdownInline(text: string): Token[] {
  return new Lexer(markdownEngine.defaults).inlineTokens(text) as Token[];
}

/** Where each token starts inside the container source it was lexed from. */
export function tokenOffsetsInContainer(
  tokens: readonly Token[] | undefined,
  container: string | undefined,
): number[] {
  let cursor = 0;
  return (tokens ?? []).map((token) => {
    const raw = typeof token.raw === "string" ? token.raw : "";
    const start = cursor;
    if (!raw) return start;
    if (container !== undefined) {
      const found = container.indexOf(raw, cursor);
      if (found >= 0) {
        cursor = found + raw.length;
        return found;
      }
    }
    cursor += raw.length;
    return start;
  });
}

function overlappingRanges(
  reveal: readonly MarkdownRevealRange[] | undefined,
  start: number,
  end: number,
): MarkdownRevealRange[] {
  return (reveal ?? [])
    .filter((range) => range.start < end && range.end > start)
    .sort((left, right) => left.start - right.start);
}

/** The pending reveal slot for an element whose source range is touched. */
export function revealSlotForElement(
  start: number,
  length: number,
  reveal: readonly MarkdownRevealRange[] | undefined,
): MarkdownRevealSlot | undefined {
  return reveal?.find((range) => range.start < start + length && range.end > start)?.slot;
}

/** Splits a text token into runs when pending reveal ranges touch it. */
export function textNodeWithReveal(
  text: string,
  rawText: string,
  rawStart: number,
  reveal: readonly MarkdownRevealRange[] | undefined,
): MarkdownTextNode {
  if (!reveal?.length || !text) return { type: "text", text };
  const rawEnd = rawStart + rawText.length;
  const overlapping = overlappingRanges(reveal, rawStart, rawEnd);
  if (overlapping.length === 0) return { type: "text", text };
  if (rawText !== text) {
    const firstSlot = overlapping[0]?.slot;
    if (firstSlot === undefined) return { type: "text", text };
    return { type: "text", text, runs: [{ text, reveal: firstSlot }] };
  }
  const runs: MarkdownTextRun[] = [];
  let consumed = 0;
  for (const range of overlapping) {
    const from = Math.max(0, range.start - rawStart);
    const to = Math.min(text.length, range.end - rawStart);
    if (to <= consumed) continue;
    const start = Math.max(consumed, from);
    if (start > consumed) runs.push({ text: text.slice(consumed, start) });
    runs.push({ text: text.slice(start, to), reveal: range.slot });
    consumed = to;
  }
  if (runs.length === 0) return { type: "text", text };
  if (consumed < text.length) runs.push({ text: text.slice(consumed) });
  return { type: "text", text, runs };
}

export interface MarkdownInlineOptions {
  readonly workspaceDir?: string;
  readonly reveal?: readonly MarkdownRevealRange[];
  readonly budget?: MarkdownParseBudget;
  readonly work?: MarkdownParseWork;
  readonly trackOffsets?: boolean;
}

interface InlineTokenFields {
  readonly text?: string;
  readonly raw?: string;
  readonly href?: string;
  readonly display?: boolean;
  readonly tokens?: Token[];
}

function inlineTokenFields(token: Token): InlineTokenFields {
  return token as Token & InlineTokenFields;
}

/** Builds the inline node list for a Markdown token sequence. */
export function buildInlineNodes(
  tokens: readonly Token[] | undefined,
  options: MarkdownInlineOptions,
  lexBareText = true,
  rawContainer?: string,
  baseOffset = 0,
): MarkdownInlineNode[] {
  const starts = tokenOffsetsInContainer(tokens, rawContainer);
  const result: MarkdownInlineNode[] = [];
  const list = tokens ?? [];
  for (let index = 0; index < list.length; index += 1) {
    const token = list[index]!;
    const fields = inlineTokenFields(token);
    const raw = typeof token.raw === "string" ? token.raw : "";
    const tokenStart = baseOffset + (starts[index] ?? 0);
    if (token.type === "strong") {
      result.push({
        type: "strong",
        raw,
        children: buildInlineNodes(fields.tokens, options, lexBareText, raw, tokenStart),
      });
      continue;
    }
    if (token.type === "em") {
      result.push({
        type: "em",
        raw,
        children: buildInlineNodes(fields.tokens, options, lexBareText, raw, tokenStart),
      });
      continue;
    }
    if (token.type === "codespan") {
      const text = fields.text ?? "";
      const reference = parseInlineFileReference(text, options.workspaceDir);
      const contentStart = raw ? Math.max(0, raw.indexOf(text)) : 0;
      if (reference) {
        result.push({
          type: "code",
          raw,
          text,
          fileReference: reference,
          ...(revealSlotForElement(tokenStart, raw.length, options.reveal) !== undefined
            ? { reveal: revealSlotForElement(tokenStart, raw.length, options.reveal) }
            : {}),
        });
      } else {
        const revealed = textNodeWithReveal(text, text, tokenStart + contentStart, options.reveal);
        result.push({
          type: "code",
          raw,
          text,
          ...(revealed.runs ? { runs: revealed.runs } : {}),
        });
      }
      continue;
    }
    if (token.type === "markdownMath") {
      const tex = fields.text ?? "";
      const display = fields.display === true;
      const html = renderMarkdownMathHtml(tex, display);
      result.push({
        type: "math",
        raw,
        tex,
        display,
        ...(html !== undefined ? { html } : {}),
      });
      continue;
    }
    if (token.type === "link") {
      const href = fields.href ?? "";
      const fileReference = parseMarkdownFileReference(href, options.workspaceDir);
      const extension = fileReference?.path.split("/").at(-1)?.split(".").at(-1)?.toLowerCase();
      const fileIcon = fileReferenceEmoji(extension);
      const previousToken = list[index - 1];
      const previousText = previousToken ? inlineTokenFields(previousToken).text : undefined;
      const hasExistingIcon = previousToken?.type === "text" && previousText?.trim() === fileIcon;
      const safe = isSafeMarkdownHref(href);
      const children = buildInlineNodes(
        fields.tokens,
        options,
        fileReference !== undefined || safe ? false : lexBareText,
        raw,
        tokenStart,
      );
      const reveal = fileReference
        ? revealSlotForElement(tokenStart, raw.length, options.reveal)
        : undefined;
      result.push({
        type: "link",
        raw,
        href,
        children,
        ...(fileReference !== undefined ? { fileReference } : {}),
        showFileIcon: !hasExistingIcon,
        ...(reveal !== undefined ? { reveal } : {}),
      });
      continue;
    }
    if (token.type === "image") {
      const href = fields.href ?? "";
      const text = fields.text ?? "";
      const reference = parseMarkdownFileReference(href, options.workspaceDir);
      result.push(
        reference
          ? { type: "image", raw, href, text, mediaPath: reference.path }
          : { type: "text", text },
      );
      continue;
    }
    if (token.type === "markdownFileReference") {
      const text = fields.text ?? "";
      const href = fields.href ?? "";
      const reference = parseMarkdownFileReference(href, options.workspaceDir);
      const reveal = reference ? revealSlotForElement(tokenStart, raw.length, options.reveal) : undefined;
      result.push({
        type: "file-literal",
        raw,
        text,
        href,
        ...(reference !== undefined ? { fileReference: reference } : {}),
        ...(reveal !== undefined ? { reveal } : {}),
      });
      continue;
    }
    if (token.type === "br") {
      result.push({ type: "br", raw });
      continue;
    }
    if (token.type === "text") {
      const text = fields.text ?? "";
      if (fields.tokens) {
        result.push(...buildInlineNodes(fields.tokens, options, lexBareText, raw || text, tokenStart));
        continue;
      }
      if (lexBareText) {
        const parsedInline = lexMarkdownInline(text);
        if (
          parsedInline.length !== 1 ||
          parsedInline[0]?.type !== "text" ||
          parsedInline[0]?.raw !== (token.raw ?? text)
        ) {
          result.push(...buildInlineNodes(parsedInline, options, false, text, tokenStart));
          continue;
        }
      }
      result.push(textNodeWithReveal(text, raw || text, tokenStart, options.reveal));
      continue;
    }
    result.push({
      type: "fallback",
      raw,
      text: typeof fields.text === "string" ? fields.text : raw,
    });
  }
  return result;
}
