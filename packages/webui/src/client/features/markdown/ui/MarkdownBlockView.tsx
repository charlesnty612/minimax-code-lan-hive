import { createElement, Fragment, type ReactElement, type ReactNode } from "react";
import { markdownBlockKey, type MarkdownBlock } from "../contracts/markdown.js";
import type { MarkdownFileReference } from "../contracts/file-reference.js";
import { MarkdownCodeBlock } from "./MarkdownCodeBlock.js";
import { MarkdownInlineView } from "./MarkdownInlineView.js";
import { MarkdownTable } from "./MarkdownTable.js";
import { MermaidDiagram } from "./MermaidDiagram.public.js";

interface MarkdownBlockViewProps {
  readonly block: MarkdownBlock;
  readonly onOpenFile?: (reference: MarkdownFileReference) => void;
}

function enterClassName(block: MarkdownBlock): string | undefined {
  return block.enter ? "webui-markdown-block-enter" : undefined;
}

function plainTextLines(text: string): ReactNode[] {
  return text.split("\n").map((line, index) => (
    <Fragment key={index}>
      {index > 0 ? <br /> : null}
      {line}
    </Fragment>
  ));
}

/** Dispatches one markdown block model to its single DOM renderer. */
export function MarkdownBlockView({ block, onOpenFile }: MarkdownBlockViewProps): ReactElement {
  const className = enterClassName(block);
  switch (block.type) {
    case "paragraph":
      return (
        <p className={className}>
          <MarkdownInlineView nodes={block.content} onOpenFile={onOpenFile} />
        </p>
      );
    case "heading":
      return createElement(
        `h${block.depth}`,
        className ? { className } : null,
        <MarkdownInlineView nodes={block.content} onOpenFile={onOpenFile} />,
      );
    case "math":
      return block.html === undefined
        ? <pre className={className}>{block.tex}</pre>
        : (
            <span
              className={className ? `webui-math webui-math-block ${className}` : "webui-math webui-math-block"}
              dangerouslySetInnerHTML={{ __html: block.html }}
            />
          );
    case "mermaid": {
      const diagram = <MermaidDiagram text={block.text} lang={block.lang} />;
      return block.enter ? <span className="webui-markdown-block-enter">{diagram}</span> : diagram;
    }
    case "code":
      return <MarkdownCodeBlock block={block} />;
    case "table":
      return <MarkdownTable block={block} onOpenFile={onOpenFile} />;
    case "blockquote":
      return (
        <blockquote className={className}>
          {block.blocks.map((child, index) => (
            <MarkdownBlockView key={markdownBlockKey(child, index)} block={child} onOpenFile={onOpenFile} />
          ))}
        </blockquote>
      );
    case "list":
      return block.ordered
        ? (
            <ol className={className}>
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
            <ul className={className}>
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
      return <hr className={className} />;
    case "space":
      return <br />;
    case "fallback":
      return <p className={className}>{block.text}</p>;
    case "plain-text":
      return <p className={className}>{plainTextLines(block.text)}</p>;
    default: {
      const unexpected: never = block;
      return unexpected;
    }
  }
}
