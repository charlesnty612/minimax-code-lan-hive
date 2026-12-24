import { describe, expect, it } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type {
  MarkdownBlock,
  MarkdownInlineNode,
} from "../../src/client/features/markdown/contracts/markdown.js";
import { parseMarkdownDocument } from "../../src/client/features/markdown/projection/parse-document.js";
import {
  DEFAULT_MARKDOWN_WINDOW_MAX_LENGTH,
  emptyMarkdownWindowState,
  markdownWindowBlocks,
  updateMarkdownWindow,
  type MarkdownWindowState,
} from "../../src/client/features/markdown/projection/incremental-window.public.js";
import { MarkdownDocument } from "../../src/client/features/markdown/ui/MarkdownDocument.public.js";

function renderBlocks(blocks: readonly MarkdownBlock[]): string {
  return renderToStaticMarkup(createElement(MarkdownDocument, { blocks }));
}

function renderSource(source: string): string {
  return renderToStaticMarkup(createElement(MarkdownDocument, { source }));
}

function assertWindowInvariants(state: MarkdownWindowState): void {
  expect(state.frozenPrefix + state.tail).toBe(state.source);
  const reparsed = parseMarkdownDocument(state.frozenPrefix).blocks;
  expect(state.frozenBlocks.map((block) => block.type)).toEqual(reparsed.map((block) => block.type));
  expect(state.frozenBlocks.map((block) => block.raw)).toEqual(reparsed.map((block) => block.raw));
  if (state.tailPlainText) {
    expect(state.dirty).toBe(true);
    expect(state.tailBlocks).toHaveLength(1);
    expect(state.tailBlocks[0]?.type).toBe("plain-text");
    expect(state.tailBlocks[0]?.type === "plain-text" ? state.tailBlocks[0].text : undefined).toBe(state.tail);
  } else {
    expect(state.dirty).toBe(false);
    expect(state.tailBlocks.every((block) => block.type !== "plain-text")).toBe(true);
  }
}

function collectInlineHrefs(nodes: readonly MarkdownInlineNode[]): string[] {
  return nodes.flatMap((node): string[] => {
    if (node.type === "link") return [node.href, ...collectInlineHrefs(node.children)];
    if (node.type === "strong" || node.type === "em") return collectInlineHrefs(node.children);
    return [];
  });
}

function collectBlockHrefs(blocks: readonly MarkdownBlock[]): string[] {
  return blocks.flatMap((block): string[] => {
    if (block.type === "paragraph" || block.type === "heading") return collectInlineHrefs(block.content);
    if (block.type === "table") {
      return [
        ...block.header.flatMap((cell) => collectInlineHrefs(cell.content)),
        ...block.rows.flatMap((row) => row.flatMap((cell) => collectInlineHrefs(cell.content))),
      ];
    }
    if (block.type === "blockquote") return collectBlockHrefs(block.blocks);
    if (block.type === "list") return block.items.flatMap((item) => collectBlockHrefs(item.blocks));
    return [];
  });
}

describe("bounded markdown window", () => {
  it("starts empty with the documented default budget", () => {
    const empty = emptyMarkdownWindowState();
    expect(empty).toEqual({
      source: "",
      frozenPrefix: "",
      frozenBlocks: [],
      referencePrelude: "",
      tail: "",
      tailBlocks: [],
      tailPlainText: false,
      dirty: false,
    });
    expect(markdownWindowBlocks(empty)).toEqual([]);
    expect(DEFAULT_MARKDOWN_WINDOW_MAX_LENGTH).toBe(16_384);
  });

  it("freezes complete top-level blocks as the source grows and keeps earlier frozen blocks", () => {
    const first = updateMarkdownWindow(undefined, "第一段。\n\n");
    assertWindowInvariants(first);

    const second = updateMarkdownWindow(first, "第一段。\n\n第二段。\n\n");
    assertWindowInvariants(second);
    expect(second.frozenPrefix.startsWith(first.frozenPrefix)).toBe(true);
    expect(second.frozenPrefix.length).toBeGreaterThan(0);

    const third = updateMarkdownWindow(second, "第一段。\n\n第二段。\n\n第三段");
    assertWindowInvariants(third);
    expect(third.frozenPrefix.startsWith(second.frozenPrefix)).toBe(true);
    expect(third.tail).toBe("第三段");
    if (second.frozenBlocks.length > 0) {
      expect(third.frozenBlocks[0]).toBe(second.frozenBlocks[0]);
    }
    expect(markdownWindowBlocks(third).map((block) => block.raw).join("")).toBe(third.source);
  });

  it("never freezes inside an open fence and freezes the fence only once it closes", () => {
    const open = updateMarkdownWindow(undefined, "before\n\n```ts\nconst a = 1;\n");
    assertWindowInvariants(open);
    expect(open.frozenPrefix).toBe("before\n\n");
    expect(open.tail).toContain("```ts");
    expect(open.tailBlocks.some((block) => block.type === "code")).toBe(true);

    const closed = updateMarkdownWindow(open, "before\n\n```ts\nconst a = 1;\n```\n");
    assertWindowInvariants(closed);
    expect(closed.frozenPrefix).toContain("```ts");
    expect(closed.frozenBlocks.some((block) => block.type === "code")).toBe(true);
  });

  it("does not freeze a trailing list until a later non-space token confirms its end", () => {
    const openList = updateMarkdownWindow(undefined, "1. item\n");
    assertWindowInvariants(openList);
    expect(openList.frozenPrefix).toBe("");

    const closedList = updateMarkdownWindow(openList, "1. item\n\nnext paragraph\n\n");
    assertWindowInvariants(closedList);
    expect(closedList.frozenPrefix).toContain("1. item");
    expect(closedList.frozenBlocks.some((block) => block.type === "list")).toBe(true);
  });

  it("degrades an over-budget tail to one plain text block and recovers structurally after the block closes", () => {
    const long = "1234567890123456789012345678901234567890";
    const degraded = updateMarkdownWindow(undefined, long, { maxTailLength: 16 });
    assertWindowInvariants(degraded);
    expect(degraded.frozenPrefix).toBe("");
    expect(degraded.tailPlainText).toBe(true);
    expect(degraded.dirty).toBe(true);
    expect(markdownWindowBlocks(degraded)).toEqual([
      { type: "plain-text", raw: long, text: long },
    ]);
    expect(renderBlocks(markdownWindowBlocks(degraded))).toContain(long);

    const recovered = updateMarkdownWindow(
      degraded,
      `${long}\n\nnext\n\n`,
      { maxTailLength: 16 },
    );
    assertWindowInvariants(recovered);
    expect(recovered.frozenPrefix.length).toBeGreaterThan(0);
    expect(recovered.frozenBlocks.some((block) => block.type === "paragraph")).toBe(true);
    expect(recovered.tailPlainText).toBe(false);
    expect(recovered.dirty).toBe(false);
  });

  it("resets the frozen prefix when the source is replaced or truncated", () => {
    const grown = updateMarkdownWindow(undefined, "第一段。\n\n第二段。\n\n第三段。\n\n");
    expect(grown.frozenPrefix.length).toBeGreaterThan(0);

    const replaced = updateMarkdownWindow(grown, "换掉");
    assertWindowInvariants(replaced);
    expect(replaced.frozenPrefix).toBe("");
    expect(replaced.frozenBlocks).toEqual([]);
    expect(replaced.tail).toBe("换掉");
    expect(markdownWindowBlocks(replaced).map((block) => block.raw).join("")).toBe("换掉");

    const truncated = updateMarkdownWindow(grown, "第一段。");
    assertWindowInvariants(truncated);
    expect(truncated.frozenPrefix).toBe("");
    expect(truncated.tail).toBe("第一段。");
  });

  it("unfreezes a frozen block when a later link reference definition resolves it", () => {
    const initial = updateMarkdownWindow(undefined, "见 [文档][ref]。\n\n下一段。\n\n");
    assertWindowInvariants(initial);
    expect(initial.frozenPrefix).toContain("[文档][ref]");

    const withDefinition = updateMarkdownWindow(
      initial,
      "见 [文档][ref]。\n\n下一段。\n\n[ref]: https://example.com\n",
    );
    assertWindowInvariants(withDefinition);
    expect(withDefinition.frozenPrefix).not.toContain("[文档][ref]");
    expect(collectBlockHrefs(markdownWindowBlocks(withDefinition))).toContain("https://example.com");
    expect(renderBlocks(markdownWindowBlocks(withDefinition))).toContain('href="https://example.com"');
  });

  it("carries link reference definitions from the frozen prefix into tail parsing", () => {
    const source = "[ref]: https://example.org\n\n已有段落。\n\n见 [文档][ref]。";
    const state = updateMarkdownWindow(undefined, source);
    assertWindowInvariants(state);
    expect(state.referencePrelude).toContain("[ref]: https://example.org");
    expect(state.tail).toContain("见 [文档][ref]。");
    expect(collectBlockHrefs(markdownWindowBlocks(state))).toContain("https://example.org");
    expect(renderBlocks(markdownWindowBlocks(state))).toContain('href="https://example.org"');
  });

  it("clamps reveal ranges to the tail and strips reveal from frozen blocks", () => {
    const source = "第一段。\n\n第二段落正在生成";
    const first = updateMarkdownWindow(undefined, source, {
      revealRuns: [
        { start: 0, end: 4, slot: 0 },
        { start: source.indexOf("第二"), end: source.length, slot: 2 },
      ],
    });
    assertWindowInvariants(first);
    expect(first.frozenPrefix).toBe("第一段。\n\n");
    expect(JSON.stringify(first.frozenBlocks)).not.toContain("reveal");
    expect(JSON.stringify(first.frozenBlocks)).not.toContain("runs");
    const markup = renderBlocks(markdownWindowBlocks(first));
    expect(markup).toContain('data-webui-reply-run="true"');
    expect(markup).toContain('data-webui-reveal="2"');
    expect(markup).not.toContain('data-webui-reveal="0"');

    const frozenOnly = updateMarkdownWindow(first, source, {
      revealRuns: [{ start: 0, end: 4, slot: 1 }],
    });
    assertWindowInvariants(frozenOnly);
    expect(renderBlocks(markdownWindowBlocks(frozenOnly))).not.toContain("data-webui-reply-run");
  });

  it("produces the same DOM from a window state as from a static document after progressive updates", () => {
    const full = [
      "# 标题",
      "",
      "第一段 **粗体** 和 `code`。",
      "",
      "> 引用 [链接](https://example.com)",
      "",
      "- 列表一",
      "- 列表二",
      "",
      "```ts",
      "const a = 1;",
      "const b = 2;",
      "```",
      "",
      "| A | B |",
      "| --- | ---: |",
      "| 1 | 2 |",
      "",
    ].join("\n");
    let state = emptyMarkdownWindowState();
    for (let end = 0; end <= full.length; end += 13) {
      state = updateMarkdownWindow(state, full.slice(0, end));
      assertWindowInvariants(state);
    }
    state = updateMarkdownWindow(state, full);
    assertWindowInvariants(state);
    expect(renderBlocks(markdownWindowBlocks(state))).toBe(renderSource(full));
  });
});
