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

// Streaming fences grow one line at a time, so the same body is highlighted
// once per slice and again when it freezes. A small LRU keeps each (language,
// body) pair from reaching hljs twice.
const MARKDOWN_HIGHLIGHT_CACHE_LIMIT = 128;
const markdownHighlightCache = new Map<string, string | undefined>();

/** hljs markup for a fence body, or `undefined` to take the plain path. */
export function highlightMarkdownCodeFence(text: string, language: string | undefined): string | undefined {
  if (!language || !hljs.getLanguage(language)) return undefined;
  const key = `${language}\u0000${text}`;
  if (markdownHighlightCache.has(key)) {
    const cached = markdownHighlightCache.get(key);
    markdownHighlightCache.delete(key);
    markdownHighlightCache.set(key, cached);
    return cached;
  }
  let rendered: string | undefined;
  try {
    const value = hljs.highlight(text, { language, ignoreIllegals: true }).value;
    rendered = value.length > 0 ? value : undefined;
  } catch {
    rendered = undefined;
  }
  if (markdownHighlightCache.size >= MARKDOWN_HIGHLIGHT_CACHE_LIMIT) {
    const oldest = markdownHighlightCache.keys().next().value as string | undefined;
    if (oldest !== undefined) markdownHighlightCache.delete(oldest);
  }
  markdownHighlightCache.set(key, rendered);
  return rendered;
}

/** Reports whether a cached highlight exists before deciding to spend a slice on it. */
export function peekMarkdownCodeFenceHighlight(
  language: string | undefined,
  text: string,
): { readonly hit: boolean; readonly html: string | undefined } {
  if (!language || !hljs.getLanguage(language)) return { hit: true, html: undefined };
  const key = `${language}\u0000${text}`;
  if (!markdownHighlightCache.has(key)) return { hit: false, html: undefined };
  const cached = markdownHighlightCache.get(key);
  markdownHighlightCache.delete(key);
  markdownHighlightCache.set(key, cached);
  return { hit: true, html: cached };
}

/** Test-only visibility into the shared highlight cache. */
export function markdownHighlightCacheSize(): number {
  return markdownHighlightCache.size;
}

/** Test-only cache reset between cases. */
export function clearMarkdownHighlightCache(): void {
  markdownHighlightCache.clear();
}

/** The line numbers a fence body warrants, in document order. */
export function markdownCodeFenceGutter(text: string): number[] {
  if (text.trim() === "") return [];
  const lines = text.endsWith("\n") ? text.slice(0, -1).split("\n") : text.split("\n");
  // SPEC-C C-2 asks for no gutter on a one-line body that ends without a
  // newline, so a single entry is not a gutter.
  return lines.length > 1 ? lines.map((_line, index) => index + 1) : [];
}
