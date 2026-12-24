import hljs from "highlight.js/lib/core";
import bash from "highlight.js/lib/languages/bash";
import c from "highlight.js/lib/languages/c";
import cpp from "highlight.js/lib/languages/cpp";
import css from "highlight.js/lib/languages/css";
import go from "highlight.js/lib/languages/go";
import java from "highlight.js/lib/languages/java";
import javascript from "highlight.js/lib/languages/javascript";
import json from "highlight.js/lib/languages/json";
import markdownLanguage from "highlight.js/lib/languages/markdown";
import python from "highlight.js/lib/languages/python";
import rust from "highlight.js/lib/languages/rust";
import typescript from "highlight.js/lib/languages/typescript";
import ini from "highlight.js/lib/languages/ini";
import xml from "highlight.js/lib/languages/xml";
import yaml from "highlight.js/lib/languages/yaml";
import type { MarkdownParseBudget } from "../contracts/markdown.js";

// The same `highlight.js/lib/core` registration the workspace file viewer
// performs: the full bundle is never imported, and `registerLanguage` is
// idempotent, so both callers share one core instance.
const MARKDOWN_CODE_LANGUAGES = {
  bash,
  c,
  cpp,
  css,
  go,
  java,
  javascript,
  json,
  markdown: markdownLanguage,
  python,
  rust,
  toml: ini,
  typescript,
  xml,
  yaml,
} as const;

for (const [name, language] of Object.entries(MARKDOWN_CODE_LANGUAGES)) {
  if (!hljs.getLanguage(name)) hljs.registerLanguage(name, language);
}

/** The language word of a fence tag, or `undefined` when there is none. */
export function markdownCodeFenceLanguage(lang: string | undefined): string | undefined {
  // marked keeps everything after the backticks, so a ```ts title="a.ts"``` fence
  // arrives as `ts title="a.ts"`.
  const name = lang?.trim().split(/\s+/u)[0];
  return name || undefined;
}

// Streaming fences grow one line at a time: caching the whole body under its
// full text never hits while the fence grows, and re-highlighting the whole
// fence on every slice spends the frame budget on text that has not changed.
// The LRU is keyed per (language, line) instead, so completed lines are reused
// when the fence grows or a later slice resumes highlighting it.
export const MARKDOWN_HIGHLIGHT_LINE_CACHE_LIMIT = 512;
const markdownHighlightLineCache = new Map<string, string | undefined>();

function markdownHighlightLineKey(language: string, line: string): string {
  return `${language}\u0000${line}`;
}

function escapeMarkdownCodeLine(line: string): string {
  return line.replace(/&/gu, "&amp;").replace(/</gu, "&lt;").replace(/>/gu, "&gt;");
}

function highlightCodeLine(line: string, language: string): string | undefined {
  if (line.length === 0) return "";
  try {
    const value = hljs.highlight(line, { language, ignoreIllegals: true }).value;
    return value.length > 0 ? value : undefined;
  } catch {
    return undefined;
  }
}

function rememberHighlightedLine(key: string, html: string | undefined): void {
  if (markdownHighlightLineCache.has(key)) markdownHighlightLineCache.delete(key);
  markdownHighlightLineCache.set(key, html);
  if (markdownHighlightLineCache.size > MARKDOWN_HIGHLIGHT_LINE_CACHE_LIMIT) {
    const oldest = markdownHighlightLineCache.keys().next().value as string | undefined;
    if (oldest !== undefined) markdownHighlightLineCache.delete(oldest);
  }
}

/** Reports whether a cached line highlight exists before deciding to spend a slice on it. */
export function peekMarkdownCodeFenceHighlight(
  language: string | undefined,
  line: string,
): { readonly hit: boolean; readonly html: string | undefined } {
  if (!language || !hljs.getLanguage(language)) return { hit: true, html: undefined };
  const key = markdownHighlightLineKey(language, line);
  if (!markdownHighlightLineCache.has(key)) return { hit: false, html: undefined };
  const cached = markdownHighlightLineCache.get(key);
  markdownHighlightLineCache.delete(key);
  markdownHighlightLineCache.set(key, cached);
  return { hit: true, html: cached };
}

/** hljs markup for a whole fence body, or `undefined` to take the plain path. */
export function highlightMarkdownCodeFence(text: string, language: string | undefined): string | undefined {
  if (!language || !hljs.getLanguage(language)) return undefined;
  try {
    const value = hljs.highlight(text, { language, ignoreIllegals: true }).value;
    return value.length > 0 ? value : undefined;
  } catch {
    return undefined;
  }
}

/** Approximate time one line needs, in the parse budget's milliseconds. */
function codeLineEstimateMs(line: string): number {
  return Math.min(2, 0.02 + line.length * 0.0005);
}

export interface MarkdownCodeFenceHighlightSlice {
  /** Highlighted HTML so far; `undefined` until at least one line is highlighted. */
  readonly html?: string;
  /** Some lines are still plain text waiting for a later slice. */
  readonly pending: boolean;
}

/**
 * Highlights a fence in line batches within the parse budget. Cached lines are
 * reused for free, uncached lines are highlighted until the deadline, and the
 * remainder is escaped plain text reported as pending so a later slice can
 * continue without re-highlighting the lines already upgraded.
 */
export function highlightMarkdownCodeFenceInSlices(
  text: string,
  language: string,
  budget: MarkdownParseBudget,
): MarkdownCodeFenceHighlightSlice {
  if (!hljs.getLanguage(language)) return { pending: false };
  const lines = text.split("\n");
  const rendered: string[] = [];
  let pending = false;
  let highlighted = false;
  for (const line of lines) {
    const cached = peekMarkdownCodeFenceHighlight(language, line);
    if (cached.hit) {
      if (cached.html !== undefined) {
        rendered.push(cached.html);
        if (cached.html.length > 0) highlighted = true;
      } else {
        rendered.push(escapeMarkdownCodeLine(line));
      }
      continue;
    }
    if (!pending && budget.deadline - budget.now() >= codeLineEstimateMs(line)) {
      const value = highlightCodeLine(line, language);
      rememberHighlightedLine(markdownHighlightLineKey(language, line), value);
      if (value !== undefined) {
        rendered.push(value);
        if (value.length > 0) highlighted = true;
      } else {
        rendered.push(escapeMarkdownCodeLine(line));
      }
      continue;
    }
    pending = true;
    rendered.push(escapeMarkdownCodeLine(line));
  }
  if (!highlighted) return { pending };
  const html = rendered.join("\n");
  return { html: html.length > 0 ? html : undefined, pending };
}

/** The line numbers a fence body warrants, in document order. */
export function markdownCodeFenceGutter(text: string): number[] {
  if (text.trim() === "") return [];
  const lines = text.endsWith("\n") ? text.slice(0, -1).split("\n") : text.split("\n");
  // SPEC-C C-2 asks for no gutter on a one-line body that ends without a
  // newline, so a single entry is not a gutter.
  return lines.length > 1 ? lines.map((_line, index) => index + 1) : [];
}
