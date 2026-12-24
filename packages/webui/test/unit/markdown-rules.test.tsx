import { describe, expect, it } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { isMarkdownMermaidFence, type MarkdownBlock } from "../../src/client/features/markdown/contracts/markdown.js";
import { parseMarkdownFileReference } from "../../src/client/features/markdown/contracts/file-reference.js";
import { parseMarkdownDocument } from "../../src/client/features/markdown/projection/parse-document.js";
import {
  highlightMarkdownCodeFence,
  markdownCodeFenceGutter,
  markdownCodeFenceLanguage,
} from "../../src/client/features/markdown/projection/code-fence.js";
import {
  MARKDOWN_MEDIA_LOAD_RETRY_LIMIT,
  MARKDOWN_MEDIA_LOAD_RETRY_MS,
  markdownInlineMediaKind,
} from "../../src/client/features/markdown/projection/media.js";
import {
  isSafeMarkdownHref,
  normalizeMarkdownSource,
  parseInlineFileReference,
} from "../../src/client/features/markdown/projection/inline-rules.js";
import { visibleMarkdownStreamSource } from "../../src/client/features/markdown/projection/streaming-guard.js";
import {
  MarkdownDocument,
  MarkdownFileMedia,
  MarkdownWorkspaceFileUrlProvider,
} from "../../src/client/features/markdown/ui/MarkdownDocument.public.js";

function render(
  source: string,
  options: {
    readonly onOpenFile?: boolean;
    readonly workspaceDir?: string;
    readonly blocks?: readonly MarkdownBlock[];
    readonly revealRuns?: readonly { start: number; end: number; slot: 0 | 1 | 2 | 3 }[];
  } = {},
): string {
  const onOpenFile = options.onOpenFile ? () => undefined : undefined;
  // Live reveal runs are parsed into the block model; the document only renders blocks.
  const blocks = options.blocks ?? (options.revealRuns
    ? parseMarkdownDocument(source, {
        workspaceDir: options.workspaceDir,
        revealRuns: options.revealRuns,
      }).blocks
    : undefined);
  return renderToStaticMarkup(
    createElement(MarkdownDocument, {
      source,
      blocks,
      onOpenFile,
      workspaceDir: options.workspaceDir,
    }),
  );
}

function renderInProvider(
  source: string,
  build?: (path: string) => string,
): string {
  return renderToStaticMarkup(
    createElement(MarkdownWorkspaceFileUrlProvider, {
      build,
      children: createElement(MarkdownDocument, { source, onOpenFile: () => undefined }),
    }),
  );
}

function visibleText(html: string): string {
  return html.replace(/<[^>]*>/gu, "");
}

describe("1 · code fence highlighting", () => {
  const languages = [
    "bash", "c", "cpp", "css", "go", "java", "javascript", "json",
    "markdown", "python", "rust", "toml", "typescript", "xml", "yaml",
  ];

  it("registers the fifteen languages on the shared core, including the toml alias", () => {
    for (const language of languages) {
      const highlighted = highlightMarkdownCodeFence("x = 1", language);
      expect(highlighted, language).toBeTypeOf("string");
      expect(highlighted?.length, language).toBeGreaterThan(0);
    }
    expect(highlightMarkdownCodeFence("key = 1", "toml")).toContain("hljs-attr");
    expect(highlightMarkdownCodeFence("x", "notalanguage")).toBeUndefined();
    expect(highlightMarkdownCodeFence("", "ts")).toBeUndefined();
    expect(markdownCodeFenceLanguage('ts title="a.ts"')).toBe("ts");
    expect(markdownCodeFenceLanguage("   ")).toBeUndefined();
  });

  it("highlights a registered fence and leaves an unknown/no-language fence byte-identical", () => {
    const highlighted = render("```ts\nconst answer = 42;\nreturn answer;\n```");
    expect(highlighted).toContain('<code class="hljs language-ts" data-language="ts">');
    expect(highlighted).toContain("hljs-keyword");
    expect(render("```notalanguage\nplain body\n```")).toBe(
      '<div data-webui-markdown="true" class="matrix-markdown webui-markdown">' +
        '<div class="webui-code-block"><pre><code data-language="notalanguage">plain body</code></pre></div>' +
        "</div>",
    );
    expect(render("```\nno lang\n```")).toBe(
      '<div data-webui-markdown="true" class="matrix-markdown webui-markdown">' +
        '<div class="webui-code-block"><pre><code data-language="">no lang</code></pre></div>' +
        "</div>",
    );
  });
});

describe("2 · code fence gutter", () => {
  it("numbers a multi-line fence and skips empty, whitespace-only and single-line bodies", () => {
    expect(markdownCodeFenceGutter("a\nb\nc")).toEqual([1, 2, 3]);
    expect(markdownCodeFenceGutter("a\n")).toEqual([]);
    expect(markdownCodeFenceGutter("a")).toEqual([]);
    expect(markdownCodeFenceGutter("")).toEqual([]);
    expect(markdownCodeFenceGutter("   \n")).toEqual([]);

    const markup = render("```ts\nconst a = 1;\nreturn a;\n```");
    expect(markup).toContain('class="webui-code-block webui-code-block--numbered"');
    expect(markup).toContain('<ol class="webui-code-gutter" aria-hidden="true"><li>1</li><li>2</li></ol><pre>');
    expect(markup.indexOf('class="webui-code-gutter"')).toBeLessThan(markup.indexOf("<pre>"));

    const unnumbered = render("```ts\n```");
    expect(unnumbered).not.toContain("webui-code-block--numbered");
    expect(unnumbered).not.toContain("webui-code-gutter");
  });
});

describe("3 · math rendering", () => {
  it("renders inline, display and fenced math and leaves prose or invalid TeX out of KaTeX", () => {
    const inline = render("值是 $a^2$ 结束");
    expect(inline).toContain('class="webui-math"');
    expect(inline).toContain("katex");

    const display = render("$$a^2 + b^2$$");
    expect(display).toContain('class="webui-math webui-math-block"');
    expect(display).toContain("katex");

    const fenced = render("```math\nx^2 + y^2\n```");
    expect(fenced).toContain('class="webui-math webui-math-block"');
    expect(fenced).toContain("katex");

    const prices = render("$5 and $10");
    expect(prices).not.toContain("webui-math");
    expect(prices).toContain("$5 and $10");

    const cjk = render("$中文$");
    expect(cjk).not.toContain("webui-math");
    expect(cjk).toContain("$中文$");

    const invalid = render("$\\frac{1}$");
    expect(invalid).not.toContain("webui-math");
    expect(invalid).toContain("<code>");

    const invalidFence = render("```math\n\\frac{1}\n```");
    expect(invalidFence).not.toContain("webui-math");
    expect(invalidFence).toContain("<pre>");
  });
});

describe("4 · mermaid fences", () => {
  it("recognises mermaid/mmd fences with trailing attributes and renders the pending container", () => {
    expect(isMarkdownMermaidFence("mermaid")).toBe(true);
    expect(isMarkdownMermaidFence("Mermaid")).toBe(true);
    expect(isMarkdownMermaidFence("mmd")).toBe(true);
    expect(isMarkdownMermaidFence("mermaid-chart")).toBe(false);
    expect(isMarkdownMermaidFence(undefined)).toBe(false);

    const source = '```mermaid title="x.mmd"\ngraph TD;\nA-->B\n```';
    const parsed = parseMarkdownDocument(source);
    expect(parsed.blocks[0]?.type).toBe("mermaid");
    const html = render(source);
    expect(html).toContain('class="webui-mermaid" data-webui-mermaid-state="pending"');
    expect(html).toContain("graph TD;");
  });
});

describe("5 · file references", () => {
  it("parses ranges, keeps outside-workspace absolute paths, rejects escapes and normalises split bullets", () => {
    expect(parseMarkdownFileReference("src/a.ts:12-14", "/workspace")).toEqual({
      path: "src/a.ts",
      lineStart: 12,
      lineEnd: 14,
    });
    expect(parseMarkdownFileReference("/repo/src/a.ts:3", "/repo")).toEqual({
      path: "src/a.ts",
      lineStart: 3,
    });
    expect(parseMarkdownFileReference("/artifacts/design.md:12", "/repo")).toEqual({
      path: "/artifacts/design.md",
      lineStart: 12,
    });
    expect(parseMarkdownFileReference("/artifacts/../secret.md", "/repo")).toBeUndefined();
    expect(parseMarkdownFileReference("https://example.com/a.ts")).toBeUndefined();
    expect(parseMarkdownFileReference("src/a\u0000.ts")).toBeUndefined();
    expect(parseMarkdownFileReference("C:/artifacts/design.md", "C:/repo")).toEqual({
      path: "C:/artifacts/design.md",
    });
    expect(parseMarkdownFileReference("C:/repo/src/a.ts:4", "C:/repo")).toEqual({
      path: "src/a.ts",
      lineStart: 4,
    });

    expect(normalizeMarkdownSource("[报告]\n(/repo/out.md) — 摘要")).toBe(
      "[报告](/repo/out.md) — 摘要",
    );
    const bullet = render("[报告]\n(/repo/out.md)\n— 摘要", { onOpenFile: true });
    expect(bullet).toContain('data-webui-file-reference="/repo/out.md"');
    expect(bullet).toContain("<span>out.md</span>");
    expect(bullet).toContain("摘要");
    expect(render("[Design](/artifacts/design.md:12)", { onOpenFile: true })).toContain(
      'data-webui-file-reference="/artifacts/design.md"',
    );
  });
});

describe("6 · inline file thresholds and anchors", () => {
  it("accepts directory paths, known extensions, extensionless names and media; dedupes the model emoji", () => {
    expect(parseInlineFileReference("src/a.ts")).toEqual({ path: "src/a.ts" });
    expect(parseInlineFileReference("a.ts")).toEqual({ path: "a.ts" });
    expect(parseInlineFileReference("tools/Dockerfile")).toEqual({ path: "tools/Dockerfile" });
    expect(parseInlineFileReference("notes.txt")).toBeUndefined();
    expect(parseInlineFileReference("README")).toBeUndefined();
    expect(parseInlineFileReference("a.png")).toEqual({ path: "a.png" });
    expect(parseInlineFileReference("https://x/a.ts")).toBeUndefined();

    const anchor = render("See `path/to/file.ts:120` now.", { onOpenFile: true });
    expect(anchor).toContain('class="webui-message-file-link"');
    expect(anchor).toContain('data-webui-file-reference="path/to/file.ts"');
    expect(anchor).toContain('title="path/to/file.ts"');
    expect(anchor).toContain('href="path/to/file.ts:120"');
    expect(anchor).toContain("<span>file.ts</span>");

    const noHandler = render("See `path/to/file.ts:120` now.");
    expect(noHandler).toContain("<code>path/to/file.ts:120</code>");
    expect(noHandler).not.toContain("webui-message-file-link");

    const plainProse = render("see path/to/file.ts:120 now", { onOpenFile: true });
    expect(plainProse).not.toContain("data-webui-file-reference");

    const withIcon = render("[app.ts](app.ts)", { onOpenFile: true });
    expect(withIcon).toContain('<span aria-hidden="true">');
    const withoutIcon = render("📘 [app.ts](app.ts)", { onOpenFile: true });
    expect(withoutIcon).not.toContain('<span aria-hidden="true">');
  });
});

describe("7 · inline media", () => {
  it("classifies extensions, renders typed media with retries and stays eager", () => {
    expect(markdownInlineMediaKind("dir/pic.PNG")).toBe("image");
    expect(markdownInlineMediaKind("clip.webm")).toBe("video");
    expect(markdownInlineMediaKind("song.m4a")).toBe("audio");
    expect(markdownInlineMediaKind("file.ts")).toBeUndefined();
    expect(markdownInlineMediaKind("Makefile")).toBeUndefined();
    expect(MARKDOWN_MEDIA_LOAD_RETRY_LIMIT).toBe(4);
    expect(MARKDOWN_MEDIA_LOAD_RETRY_MS).toBe(800);

    const build = (path: string) => `/api/ws${path}`;
    const image = renderInProvider("![图示](/repo/pic.png)", build);
    expect(image).toContain('data-webui-file-media="image"');
    expect(image).toContain('src="/api/ws/repo/pic.png"');
    expect(image).toContain('alt="pic.png"');
    expect(image).not.toContain("loading=");

    const video = renderInProvider("[clip.mp4](/repo/clip.mp4)", build);
    expect(video).toContain("<video");
    expect(video).toContain('data-webui-file-media="video"');

    const audio = renderInProvider("[song.mp3](/repo/song.mp3)", build);
    expect(audio).toContain("<audio");
    expect(audio).toContain('data-webui-file-media="audio"');

    const noProvider = render("![图示](/repo/pic.png)");
    expect(noProvider).not.toContain("webui-message-file-media");

    const standalone = renderToStaticMarkup(
      createElement(MarkdownWorkspaceFileUrlProvider, {
        build,
        children: createElement(MarkdownFileMedia, { path: "/repo/pic.png" }),
      }),
    );
    expect(standalone).toContain('src="/api/ws/repo/pic.png"');
  });
});

describe("8 · link safety", () => {
  it("allows hash, http(s), mailto and relative targets and rejects protocol-relative or other schemes", () => {
    expect(isSafeMarkdownHref("#section")).toBe(true);
    expect(isSafeMarkdownHref("https://example.com")).toBe(true);
    expect(isSafeMarkdownHref("http://example.com")).toBe(true);
    expect(isSafeMarkdownHref("mailto:a@b.c")).toBe(true);
    expect(isSafeMarkdownHref("docs/readme.md")).toBe(true);
    expect(isSafeMarkdownHref("//example.com/x")).toBe(false);
    expect(isSafeMarkdownHref("javascript:alert(1)")).toBe(false);
    expect(isSafeMarkdownHref("data:text/html,x")).toBe(false);

    const safe = render("[go](https://example.com/a)");
    expect(safe).toContain('<a href="https://example.com/a" rel="noreferrer">go</a>');
    const unsafe = render("[click](javascript:alert(1))");
    expect(unsafe).not.toContain("<a ");
    expect(unsafe).toContain("click");
    const protocolRelative = render("[x](//example.com/a)");
    expect(protocolRelative).not.toContain("<a ");
  });
});

describe("9 · inline re-lexing rules", () => {
  it("keeps link labels single-anchor and re-lexes bare text inside lists and quotes", () => {
    const bare = render("https://example.com/a/b");
    expect(bare.match(/<a\b/gu)?.length).toBe(1);
    expect(bare).toContain('href="https://example.com/a/b"');
    expect(visibleText(bare)).toBe("https://example.com/a/b");

    const labelled = render("[https://example.com/a/b](https://example.com/a/b)");
    expect(labelled.match(/<a\b/gu)?.length).toBe(1);
    expect(visibleText(labelled)).toBe("https://example.com/a/b");

    const inList = render("- see https://example.com/a\n- **strong**");
    expect(inList).toContain("<ul>");
    expect(inList.match(/<a\b/gu)?.length).toBe(1);
    expect(inList).toContain("<strong>strong</strong>");

    const inQuote = render("> see https://example.com/a");
    expect(inQuote).toContain("<blockquote>");
    expect(inQuote.match(/<a\b/gu)?.length).toBe(1);

    const nestedCode = render("- see `src/a.ts`", { onOpenFile: true });
    expect(nestedCode).toContain('data-webui-file-reference="src/a.ts"');
  });
});

describe("10 · tables", () => {
  it("renders the table shell, header/body and column alignment; a cell alignment wins over the column", () => {
    const markup = render("| 左 | 中 | 右 |\n| :--- | :---: | ---: |\n| a | b | c |");
    expect(markup).toContain('class="webui-table-shell"');
    expect(markup).toContain("<thead>");
    expect(markup).toContain("<tbody>");
    expect(markup).toContain('style="text-align:left"');
    expect(markup).toContain('style="text-align:center"');
    expect(markup).toContain('style="text-align:right"');

    const parsed = parseMarkdownDocument("| 左 | 中 | 右 |\n| :--- | :---: | ---: |\n| a | b | c |");
    const table = parsed.blocks.find((block) => block.type === "table");
    expect(table?.type === "table" ? table.align : undefined).toEqual(["left", "center", "right"]);

    const cellFirst = render("", {
      blocks: [{
        type: "table",
        raw: "",
        align: ["left", "center"],
        header: [
          { align: "right", content: [{ type: "text", text: "H" }] },
          { align: "center", content: [{ type: "text", text: "C" }] },
        ],
        rows: [[{ align: "left", content: [{ type: "text", text: "r" }] }]],
      }],
    });
    expect(cellFirst.match(/style="text-align:right"/gu)?.length).toBe(1);
    expect(cellFirst.match(/style="text-align:center"/gu)?.length).toBe(1);
    expect(cellFirst.match(/style="text-align:left"/gu)?.length).toBe(1);
  });
});

describe("11 · basic blocks", () => {
  it("renders headings, paragraphs, quotes, nested lists, rules, breaks, fallback and plain text", () => {
    const markup = render(
      "# H1\n\n###### H6\n\npara\n\n> quote\n\n1. one\n2. two\n\n- a\n  - nested\n\n---\n\nline1  \nline2",
    );
    expect(markup).toContain("<h1>H1</h1>");
    expect(markup).toContain("<h6>H6</h6>");
    expect(markup).toContain("<p>para</p>");
    expect(markup).toContain("<blockquote>");
    expect(markup).toContain("<ol>");
    expect(markup.match(/<ul>/gu)?.length).toBe(2);
    expect(markup).toContain("<li>");
    expect(markup).toContain("<hr");
    expect(markup).toContain("<br");
    for (let depth = 2; depth <= 5; depth += 1) {
      const heading = `${"#".repeat(depth)} H${depth}`;
      expect(render(heading)).toContain(`<h${depth}>H${depth}</h${depth}>`);
    }
    const fallback = render("", {
      blocks: [{ type: "fallback", raw: "raw", text: "fallback text" }],
    });
    expect(fallback).toContain("<p>fallback text</p>");
    const plain = render("", {
      blocks: [{ type: "plain-text", raw: "a\nb", text: "a\nb" }],
    });
    expect(plain).toContain("a<br");
    expect(plain).toContain("b");
  });
});

describe("12 · streaming visibility guard", () => {
  it("hides an incomplete or complete renderer-owned asset tag but keeps code and escaped literal text", () => {
    expect(visibleMarkdownStreamSource('正文 <deliver-assets><media src="a">')).toBe("正文 ");
    expect(visibleMarkdownStreamSource("正文 <deliv")).toBe("正文 ");
    expect(visibleMarkdownStreamSource("正文 <media")).toBe("正文 ");
    expect(visibleMarkdownStreamSource("正文 <image-gallery>")).toBe("正文 ");
    expect(visibleMarkdownStreamSource("正文 <div>ok")).toBe("正文 <div>ok");
    expect(visibleMarkdownStreamSource("正文 \\<media")).toBe("正文 \\<media");
    const fenced = "```html\n<media\n```";
    expect(visibleMarkdownStreamSource(fenced)).toBe(fenced);
  });
});

describe("13 · workspace file URL provider", () => {
  it("serves file media through the single provider context and is empty without it", () => {
    const html = renderInProvider("[audio.wav](/repo/audio.wav)", (path) => `/workspace-media${path}`);
    expect(html).toContain('data-webui-file-media="audio"');
    expect(html).toContain('src="/workspace-media/repo/audio.wav"');
    const withoutBuilder = renderInProvider("[audio.wav](/repo/audio.wav)");
    expect(withoutBuilder).not.toContain("webui-message-file-media");
  });
});

describe("15 · reveal runs and block enter markers", () => {
  it("splits text into reveal slots only where ranges ask and leaves settled content unmarked", () => {
    const revealed = render("hello world", {
      revealRuns: [
        { start: 0, end: 5, slot: 1 },
        { start: 6, end: 11, slot: 3 },
      ],
    });
    expect(revealed).toContain('<span data-webui-reply-run="true" data-webui-reply-reveal="1">hello</span>');
    expect(revealed).toContain('<span data-webui-reply-run="true" data-webui-reply-reveal="3">world</span>');
    expect(revealed).not.toContain('data-webui-reply-reveal="0"');

    const settled = render("hello world");
    expect(settled).not.toContain("data-webui-reply-run");

    const strong = render("**bold**", { revealRuns: [{ start: 2, end: 4, slot: 1 }] });
    expect(strong).toContain('<strong><span data-webui-reply-run="true" data-webui-reply-reveal="1">bo</span>ld</strong>');

    const code = render("```ts\nconst a = 1;\n```", {
      revealRuns: [{ start: 0, end: 21, slot: 2 }],
    });
    expect(code).toContain('data-webui-reply-run="true"');
    expect(code).toContain('data-webui-reply-reveal="2"');
    expect(code).not.toContain('class="hljs language-ts"');

    const rawBullet = "[报告]\n(/repo/out.md) — 摘要";
    const mapped = render(rawBullet, {
      onOpenFile: true,
      revealRuns: [{ start: rawBullet.length - 2, end: rawBullet.length, slot: 3 }],
    });
    expect(mapped).toContain('<span data-webui-reply-run="true" data-webui-reply-reveal="3">摘要</span>');
  });

  it("puts the one-off block enter class on each block carrier that supports it", () => {
    const blocks: readonly MarkdownBlock[] = [
      { type: "paragraph", raw: "p", enter: true, content: [{ type: "text", text: "p" }] },
      { type: "heading", raw: "# h", depth: 1, enter: true, content: [{ type: "text", text: "h" }] },
      { type: "code", raw: "", text: "x", gutter: [], enter: true },
      { type: "table", raw: "", header: [{ content: [] }], rows: [], enter: true },
      { type: "blockquote", raw: "", enter: true, blocks: [] },
      { type: "list", raw: "", ordered: false, enter: true, items: [] },
      { type: "hr", raw: "", enter: true },
      { type: "fallback", raw: "", text: "f", enter: true },
    ];
    const html = render("", { blocks });
    expect(html.match(/webui-markdown-block-enter/gu)?.length).toBe(blocks.length);
    expect(render("", { blocks: [{ type: "paragraph", raw: "p", content: [{ type: "text", text: "p" }] }] }))
      .not.toContain("webui-markdown-block-enter");
  });
});
