import type { ReactElement } from "react";
import type { MarkdownBlock } from "../contracts/markdown.js";
import { MarkdownTextRuns } from "./MarkdownInlineView.js";

type MarkdownCodeBlockModel = Extract<MarkdownBlock, { type: "code" }>;

/** Renders one fenced code block, its gutter and its highlighted body. */
export function MarkdownCodeBlock({ block }: { readonly block: MarkdownCodeBlockModel }): ReactElement {
  const numbered = block.gutter.length > 0;
  const rootClass = `webui-code-block${numbered ? " webui-code-block--numbered" : ""}${block.enter ? " webui-markdown-block-enter" : ""}`;
  const body = block.highlightedHtml !== undefined && !block.runs
    ? (
        <code
          className={`hljs language-${block.language}`}
          data-language={block.lang}
          dangerouslySetInnerHTML={{ __html: block.highlightedHtml }}
        />
      )
    : (
        <code data-language={block.lang}>
          {block.runs ? <MarkdownTextRuns runs={block.runs} /> : block.text}
        </code>
      );
  return (
    <div className={rootClass}>
      {numbered ? (
        <ol className="webui-code-gutter" aria-hidden="true">
          {block.gutter.map((lineNumber) => <li key={lineNumber}>{lineNumber}</li>)}
        </ol>
      ) : null}
      <pre>{body}</pre>
    </div>
  );
}
