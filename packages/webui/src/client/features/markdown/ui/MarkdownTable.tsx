import type { ReactElement } from "react";
import type { MarkdownBlock } from "../contracts/markdown.js";
import type { MarkdownFileReference } from "../contracts/file-reference.js";
import { MarkdownInlineView } from "./MarkdownInlineView.js";

type MarkdownTableBlockModel = Extract<MarkdownBlock, { type: "table" }>;

/** Renders one markdown table with cell-first alignment. */
export function MarkdownTable({
  block,
  onOpenFile,
}: {
  readonly block: MarkdownTableBlockModel;
  readonly onOpenFile?: (reference: MarkdownFileReference) => void;
}): ReactElement {
  const rootClass = `webui-table-shell${block.enter ? " webui-markdown-block-enter" : ""}`;
  return (
    <div className={rootClass}>
      <table>
        <thead>
          <tr>
            {block.header.map((cell, index) => (
              <th key={index} style={cell.align ? { textAlign: cell.align } : undefined}>
                <MarkdownInlineView nodes={cell.content} onOpenFile={onOpenFile} />
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {block.rows.map((row, rowIndex) => (
            <tr key={rowIndex}>
              {row.map((cell, cellIndex) => (
                <td key={cellIndex} style={cell.align ? { textAlign: cell.align } : undefined}>
                  <MarkdownInlineView nodes={cell.content} onOpenFile={onOpenFile} />
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
