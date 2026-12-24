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

// Streaming fences grow line by line, so a whole-block cache keyed by the full
// body only hits once the fence stops changing. Highlighting a fence in
// per-line batches would split multi-line tokens (block comments, template
// literals) and mis-colour their continuation lines, so a live fence upgrades
// only as one whole block: until a slice can afford the whole highlight the
// fence stays escaped plain text, and a cache hit costs nothing.
const MARKDOWN_HIGHLIGHT_CACHE_LIMIT = 128;
// Large fences stay out of the cache: each growth of a live fence would
// otherwise retain another copy of the whole body.
const MARKDOWN_HIGHLIGHT_CACHE_MAX_LENGTH = 16_384;
const markdownHighlightCache = new Map<string, string | undefined>();

function markdownHighlightKey(language: string, text: string): string {
  return `${language}\u0000${text}`;
}

function readCachedHighlight(key: string): { readonly hit: boolean; readonly html: string | undefined } {
  if (!markdownHighlightCache.has(key)) return { hit: false, html: undefined };
  const cached = markdownHighlightCache.get(key);
  markdownHighlightCache.delete(key);
  markdownHighlightCache.set(key, cached);
  return { hit: true, html: cached };
}

function rememberHighlight(key: string, text: string, html: string | undefined): void {
  if (text.length > MARKDOWN_HIGHLIGHT_CACHE_MAX_LENGTH) return;
  if (markdownHighlightCache.has(key)) markdownHighlightCache.delete(key);
  markdownHighlightCache.set(key, html);
  if (markdownHighlightCache.size > MARKDOWN_HIGHLIGHT_CACHE_LIMIT) {
    const oldest = markdownHighlightCache.keys().next().value as string | undefined;
    if (oldest !== undefined) markdownHighlightCache.delete(oldest);
  }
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

/** Approximate time one whole-fence highlight needs, in the budget's milliseconds. */
function codeBlockEstimateMs(text: string): number {
  return Math.min(12, 0.05 + text.length * 0.001);
}

export interface MarkdownCodeFenceHighlightResult {
  /** Whole-fence highlighted HTML; `undefined` when there is none. */
  readonly html?: string;
  /** The fence stays escaped plain text and waits for a later slice. */
  readonly pending: boolean;
}

/**
 * Highlights a fence as one block within the slice budget. Multi-line token
 * state is only correct on the whole body, so when the remaining budget cannot
 * pay for the whole highlight the fence stays escaped plain text and reports
 * `pending`; a cached highlight is returned without consulting the deadline.
 */
export function highlightMarkdownCodeFenceWithinBudget(
  text: string,
  language: string,
  budget: MarkdownParseBudget,
): MarkdownCodeFenceHighlightResult {
  if (!hljs.getLanguage(language)) return { pending: false };
  const key = markdownHighlightKey(language, text);
  const cached = readCachedHighlight(key);
  if (cached.hit) {
    return cached.html !== undefined ? { html: cached.html, pending: false } : { pending: false };
  }
  if (budget.deadline - budget.now() < codeBlockEstimateMs(text)) return { pending: true };
  const html = highlightMarkdownCodeFence(text, language);
  rememberHighlight(key, text, html);
  return html !== undefined ? { html, pending: false } : { pending: false };
}

/** The line numbers a fence body warrants, in document order. */
export function markdownCodeFenceGutter(text: string): number[] {
  if (text.trim() === "") return [];
  const lines = text.endsWith("\n") ? text.slice(0, -1).split("\n") : text.split("\n");
  // SPEC-C C-2 asks for no gutter on a one-line body that ends without a
  // newline, so a single entry is not a gutter.
  return lines.length > 1 ? lines.map((_line, index) => index + 1) : [];
}
