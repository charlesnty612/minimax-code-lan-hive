import { createElement, Fragment, useState, type ReactElement, type ReactNode } from "react";
import { markdownBlockKey, type MarkdownBlock } from "../contracts/markdown.js";
import type { MarkdownFileReference } from "../contracts/file-reference.js";
import { MarkdownCodeBlock } from "./MarkdownCodeBlock.js";
import { MarkdownInlineView, MarkdownTextRuns } from "./MarkdownInlineView.js";
import { MarkdownTable } from "./MarkdownTable.js";
import { MermaidDiagram } from "./MermaidDiagram.public.js";

interface MarkdownBlockViewProps {
  readonly block: MarkdownBlock;
  readonly onOpenFile?: (reference: MarkdownFileReference) => void;
}

function plainTextLines(text: string): ReactNode[] {
  return text.split("\n").map((line, index) => (
    <Fragment key={index}>
      {index > 0 ? <br /> : null}
      {line}
    </Fragment>
  ));
}

// A fence may acquire its language in a later chunk. Only the first mount
// of the recognized diagram starts its entrance, even as its body grows.
function DiagramBlock({ block }: { block: Extract<MarkdownBlock, { type: "math" | "mermaid" }> }): ReactElement {
  const [enter] = useState(block.enter);
  const className = enter ? "webui-markdown-block-enter" : undefined;
  if (block.type === "mermaid") {
    return <div className={className}><MermaidDiagram text={block.text} lang={block.lang} /></div>;
  }
  return block.html === undefined
    ? <pre className={className}>{block.tex}</pre>
    : <span className={className ? `webui-math webui-math-block ${className}` : "webui-math webui-math-block"}
        dangerouslySetInnerHTML={{ __html: block.html }} />;
}

/** Dispatches one markdown block model to its single DOM renderer. */
export function MarkdownBlockView({ block, onOpenFile }: MarkdownBlockViewProps): ReactElement {
  switch (block.type) {
    case "paragraph":
      return (
        <p>
          <MarkdownInlineView nodes={block.content} onOpenFile={onOpenFile} />
        </p>
      );
    case "heading":
      return createElement(
        `h${block.depth}`,
        null,
        <MarkdownInlineView nodes={block.content} onOpenFile={onOpenFile} />,
      );
    case "math":
    case "mermaid":
      return <DiagramBlock block={block} />;
    case "code":
      return <MarkdownCodeBlock block={block} />;
    case "table":
      return <MarkdownTable block={block} onOpenFile={onOpenFile} />;
    case "blockquote":
      return (
        <blockquote>
          {block.blocks.map((child, index) => (
            <MarkdownBlockView key={markdownBlockKey(child, index)} block={child} onOpenFile={onOpenFile} />
          ))}
        </blockquote>
      );
    case "list":
      return block.ordered
        ? (
            <ol>
              {block.items.map((item, index) => (
                <li key={item.blocks[0]?.offset !== undefined ? `item@${item.blocks[0].offset}` : index}>
                  {item.blocks.map((child, childIndex) => (
                    <MarkdownBlockView key={markdownBlockKey(child, childIndex)} block={child} onOpenFile={onOpenFile} />
                  ))}
                </li>
              ))}
            </ol>
          )
        : (
            <ul>
              {block.items.map((item, index) => (
                <li key={item.blocks[0]?.offset !== undefined ? `item@${item.blocks[0].offset}` : index}>
                  {item.blocks.map((child, childIndex) => (
                    <MarkdownBlockView key={markdownBlockKey(child, childIndex)} block={child} onOpenFile={onOpenFile} />
                  ))}
                </li>
              ))}
            </ul>
          );
    case "hr":
      return <hr />;
    case "space":
      return <br />;
    case "fallback":
      return <p>{block.text}</p>;
    case "plain-text":
      return (
        <p>
          {block.runs ? <MarkdownTextRuns runs={block.runs} renderText={plainTextLines} /> : plainTextLines(block.text)}
        </p>
      );
    default: {
      const unexpected: never = block;
      return unexpected;
    }
  }
}
