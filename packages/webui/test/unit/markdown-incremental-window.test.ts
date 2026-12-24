import { describe, expect, it } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import {
  clearMarkdownRevealMarker,
  markdownBlockKey,
  type MarkdownBlock,
  type MarkdownInlineNode,
} from "../../src/client/features/markdown/contracts/markdown.js";
import {
  parseMarkdownDocument,
  parseMarkdownDocumentWithWork,
} from "../../src/client/features/markdown/projection/parse-document.js";
import {
  MARKDOWN_HIGHLIGHT_LINE_CACHE_LIMIT,
  highlightMarkdownCodeFenceInSlices,
  peekMarkdownCodeFenceHighlight,
} from "../../src/client/features/markdown/projection/code-fence.js";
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
    expect(state.dirty).toBe(state.pendingUpgrade);
    if (!state.pendingUpgrade) {
      expect(state.tailBlocks.every((block) => block.type !== "plain-text")).toBe(true);
    }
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
      overWindow: false,
      pendingUpgrade: false,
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
    expect(degraded.overWindow).toBe(true);
    expect(markdownWindowBlocks(degraded)).toEqual([
      { type: "plain-text", raw: long, text: long, offset: 0 },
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

  it("keeps frozen blocks structural when a later definition unfreezes them under an exhausted budget", () => {
    const text = "前言。\n\n见 [文档][ref]。\n\n下一段。\n\n";
    const initial = updateMarkdownWindow(undefined, text);
    assertWindowInvariants(initial);
    expect(initial.frozenPrefix.startsWith("前言。")).toBe(true);
    expect(initial.frozenPrefix).toContain("[文档][ref]");

    const unfrozen = updateMarkdownWindow(initial, `${text}[ref]: https://example.com\n`, {
      budget: { now: () => 10, deadline: 5 },
    });
    expect(unfrozen.frozenPrefix).toBe("前言。\n\n");
    expect(unfrozen.frozenBlocks.some((block) => block.type === "paragraph")).toBe(true);
    expect(unfrozen.frozenBlocks.every((block) => block.type !== "plain-text")).toBe(true);
    assertWindowInvariants(unfrozen);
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
    expect(markup).toContain('data-webui-reply-reveal="2"');
    expect(markup).not.toContain('data-webui-reply-reveal="0"');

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

describe("markdown parse budget and stable keys", () => {
  it("stops at the deadline, shows the remainder as final plain text and reports the truncation", () => {
    let calls = 0;
    const work = { truncated: false, highlightPending: false };
    const parsed = parseMarkdownDocumentWithWork("第一段\n\n第二段", {
      trackOffsets: true,
      work,
      budget: { now: () => { calls += 1; return calls; }, deadline: 2 },
    });
    expect(calls).toBeGreaterThanOrEqual(2);
    expect(work.truncated).toBe(true);
    expect(parsed.model.blocks.map((block) => block.type)).toEqual(["paragraph", "plain-text"]);
    expect(parsed.model.blocks[1]?.raw).toContain("第二段");
    expect(parsed.model.blocks[1]?.type === "plain-text" ? parsed.model.blocks[1].text : undefined).toBe(parsed.model.blocks[1]?.raw);
    expect(parsed.model.blocks[1]?.offset).toBe(3);
  });

  it("defers a fresh code highlight when the remaining budget is short, then upgrades it from cache", () => {
    const fence = "```ts\nconst a = 1;\n```";
    const work = { truncated: false, highlightPending: false };
    let call = 0;
    const tight = parseMarkdownDocumentWithWork(fence, {
      work,
      budget: { now: () => (call++ === 0 ? 0 : 10), deadline: 5 },
    });
    const pendingBlock = tight.model.blocks[0];
    expect(work.highlightPending).toBe(true);
    expect(pendingBlock?.type === "code" && pendingBlock.highlightPending).toBe(true);
    expect(pendingBlock?.type === "code" ? pendingBlock.highlightedHtml : undefined).toBeUndefined();

    const generousWork = { truncated: false, highlightPending: false };
    const upgraded = parseMarkdownDocumentWithWork(fence, {
      work: generousWork,
      budget: { now: () => 0, deadline: 100 },
    });
    const upgradedBlock = upgraded.model.blocks[0];
    expect(generousWork.highlightPending).toBe(false);
    expect(upgradedBlock?.type === "code" && upgradedBlock.highlightPending).toBeUndefined();
    expect(upgradedBlock?.type === "code" ? upgradedBlock.highlightedHtml : undefined).toContain("hljs-");
    const cachedLine = peekMarkdownCodeFenceHighlight("ts", "const a = 1;");
    expect(cachedLine.hit).toBe(true);
    expect(cachedLine.html).toContain("hljs-");

    // A cached highlight is reused even under a slice that refuses new highlights.
    const cachedWork = { truncated: false, highlightPending: false };
    let cachedCall = 0;
    const cached = parseMarkdownDocumentWithWork(fence, {
      work: cachedWork,
      budget: { now: () => (cachedCall++ === 0 ? 0 : 10), deadline: 5 },
    });
    expect(cachedWork.highlightPending).toBe(false);
    expect(cached.model.blocks[0]?.type === "code" ? cached.model.blocks[0].highlightedHtml : undefined).toContain("hljs-");
  });

  it("highlights a growing fence line by line and reuses the cached lines", () => {
    const text = "const first = 1;\nconst second = 2;\nconst third = 3;";
    let calls = 0;
    const firstSlice = highlightMarkdownCodeFenceInSlices(text, "ts", {
      now: () => {
        calls += 1;
        return calls === 1 ? 0 : 10;
      },
      deadline: 5,
    });
    expect(firstSlice.pending).toBe(true);
    expect(firstSlice.html).toContain("hljs-keyword");
    expect(firstSlice.html).toContain("const second = 2;");
    expect(firstSlice.html).toContain("const third = 3;");
    expect(peekMarkdownCodeFenceHighlight("ts", "const first = 1;").hit).toBe(true);
    expect(peekMarkdownCodeFenceHighlight("ts", "const second = 2;").hit).toBe(false);
    expect(peekMarkdownCodeFenceHighlight("ts", "const first = 1;").html).toContain("hljs-keyword");

    const secondSlice = highlightMarkdownCodeFenceInSlices(text, "ts", { now: () => 0, deadline: 100 });
    expect(secondSlice.pending).toBe(false);
    expect(secondSlice.html).toContain("hljs-keyword");
    expect(secondSlice.html).not.toContain("const second = 2;");
    expect(secondSlice.html).toContain('<span class="hljs-keyword">const</span> second');
  });

  it("bounds the shared line highlight cache", () => {
    const total = MARKDOWN_HIGHLIGHT_LINE_CACHE_LIMIT + 20;
    for (let index = 0; index < total; index += 1) {
      highlightMarkdownCodeFenceInSlices(`const lruValue${index} = ${index};`, "ts", {
        now: () => 0,
        deadline: 100,
      });
    }
    expect(peekMarkdownCodeFenceHighlight("ts", "const lruValue0 = 0;").hit).toBe(false);
    expect(peekMarkdownCodeFenceHighlight("ts", "const lruValue19 = 19;").hit).toBe(false);
    expect(peekMarkdownCodeFenceHighlight("ts", "const lruValue20 = 20;").hit).toBe(true);
    expect(peekMarkdownCodeFenceHighlight("ts", `const lruValue${total - 1} = ${total - 1};`).hit).toBe(true);
  });

  it("degrades a budget-exhausted tail to plain text and upgrades it on the next slice", () => {
    const source = "first line\nsecond line";
    // Calls: entry check (1), token span check (2), tail check (3), block build (4).
    let calls = 0;
    const degraded = updateMarkdownWindow(undefined, source, {
      budget: { now: () => { calls += 1; return calls; }, deadline: 4 },
    });
    assertWindowInvariants(degraded);
    expect(degraded.overWindow).toBe(false);
    expect(degraded.tailPlainText).toBe(false);
    expect(degraded.pendingUpgrade).toBe(true);
    expect(degraded.dirty).toBe(true);
    expect(degraded.tailBlocks[0]).toMatchObject({ type: "plain-text", text: source, offset: 0 });

    const upgraded = updateMarkdownWindow(degraded, source);
    assertWindowInvariants(upgraded);
    expect(upgraded.dirty).toBe(false);
    expect(upgraded.pendingUpgrade).toBe(false);
    expect(upgraded.tailBlocks.map((block) => block.type)).toEqual(["paragraph"]);
  });

  it("keeps block offsets stable as the source grows and derives keys from them", () => {
    const first = updateMarkdownWindow(undefined, "one\n\ntwo");
    const firstKeys = markdownWindowBlocks(first).map((block, index) => markdownBlockKey(block, index));
    const grown = updateMarkdownWindow(first, "one\n\ntwo\n\nthree");
    const grownBlocks = markdownWindowBlocks(grown);
    const grownKeys = grownBlocks.map((block, index) => markdownBlockKey(block, index));
    expect(grownKeys.slice(0, firstKeys.length)).toEqual(firstKeys);
    expect(new Set(grownKeys).size).toBe(grownKeys.length);
    expect(grownBlocks.every((block) => block.offset !== undefined)).toBe(true);
  });

  it("clears a reveal marker only from the element that animated", () => {
    const attrs = new Map([["data-webui-reply-reveal", "0"]]);
    const element = {
      hasAttribute: (name: string) => attrs.has(name),
      removeAttribute: (name: string) => { attrs.delete(name); },
    };
    clearMarkdownRevealMarker({ target: element });
    expect(attrs.has("data-webui-reply-reveal")).toBe(false);
    const other = new Map([["data-webui-reply-run", "true"]]);
    const target = {
      hasAttribute: (name: string) => other.has(name),
      removeAttribute: (name: string) => { other.delete(name); },
    };
    clearMarkdownRevealMarker({ target });
    expect(other.get("data-webui-reply-run")).toBe("true");
    expect(() => clearMarkdownRevealMarker({ target: null })).not.toThrow();
  });
});
