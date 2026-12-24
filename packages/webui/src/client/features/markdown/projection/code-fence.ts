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

/** hljs markup for a fence body, or `undefined` to take the plain path. */
export function highlightMarkdownCodeFence(text: string, language: string | undefined): string | undefined {
  if (!language || !hljs.getLanguage(language)) return undefined;
  try {
    const value = hljs.highlight(text, { language, ignoreIllegals: true }).value;
    return value.length > 0 ? value : undefined;
  } catch {
    return undefined;
  }
}

/** The line numbers a fence body warrants, in document order. */
export function markdownCodeFenceGutter(text: string): number[] {
  if (text.trim() === "") return [];
  const lines = text.endsWith("\n") ? text.slice(0, -1).split("\n") : text.split("\n");
  // SPEC-C C-2 asks for no gutter on a one-line body that ends without a
  // newline, so a single entry is not a gutter.
  return lines.length > 1 ? lines.map((_line, index) => index + 1) : [];
}
