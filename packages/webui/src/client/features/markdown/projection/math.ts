import katex from "katex";
import type { Token, TokenizerExtension } from "marked";

/**
 * Chinese characters and the punctuation that comes with them.
 *
 * Used to tell prose that merely contains dollars from a formula: a formula
 * is not written in Chinese, so a dollar-delimited run that carries Chinese
 * is prose.
 */
export const MARKDOWN_MATH_CJK_PATTERN = /[\u3000-\u303f\u3400-\u4dbf\u4e00-\u9fff\uff00-\uffef]/u;

/** Renders math to KaTeX markup, or `undefined` when KaTeX rejects it. */
export function renderMarkdownMathHtml(tex: string, display: boolean): string | undefined {
  try {
    return katex.renderToString(tex, { displayMode: display });
  } catch {
    return undefined;
  }
}

/** The inline math tokenizer shared by every parsed document. */
export function createMarkdownMathExtension(): TokenizerExtension {
  return {
    name: "markdownMath",
    level: "inline",
    start(source) {
      const index = source.search(/\$\$?|\\\(/u);
      return index >= 0 ? index : undefined;
    },
    tokenizer(source) {
      const match = source.match(/^(\$\$?)([\s\S]+?)\1/u);
      if (!match) return undefined;
      const delimiter = match[1];
      const body = match[2];
      if (delimiter === undefined || body === undefined) return undefined;
      // A single dollar is inline math only. It cannot cross a line or
      // attach to a number, so ordinary prose such as "$5 and $10" stays
      // prose. Display math keeps the existing multiline behaviour.
      if (delimiter === "$" && (body.includes("\n") || /^\d/u.test(body))) return undefined;
      // A run between two dollars that carries Chinese words is prose that
      // happens to contain dollars — a shell variable, a price, a stray
      // symbol. Read as math it swallowed the paragraph, and KaTeX then
      // complained about every Chinese character in it. Math is not written
      // in Chinese, so a body that carries it is not math.
      if (MARKDOWN_MATH_CJK_PATTERN.test(body)) return undefined;
      return {
        type: "markdownMath",
        raw: match[0],
        text: body,
        display: delimiter === "$$",
      } as Token & { readonly display: boolean };
    },
  };
}
