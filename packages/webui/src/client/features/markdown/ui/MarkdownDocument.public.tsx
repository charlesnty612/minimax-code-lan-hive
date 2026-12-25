import { memo, useMemo, type ReactElement, type ReactNode } from "react";
import {
  clearMarkdownRevealMarker,
  markdownBlockKey,
  type MarkdownBlock,
  type MarkdownRevealRange,
  type MarkdownWorkspaceFileUrlBuilder,
} from "../contracts/markdown.js";
import type { MarkdownFileReference } from "../contracts/file-reference.js";
import { parseMarkdownDocument } from "../projection/parse-document.js";
import { MarkdownTextRuns } from "./MarkdownInlineView.js";
import { textNodeWithReveal } from "../projection/inline-rules.js";
import { MarkdownBlockView } from "./MarkdownBlockView.js";
import {
  MarkdownFileMedia as MarkdownFileMediaView,
  MarkdownWorkspaceFileUrlContext,
} from "./MarkdownMedia.js";

// Frozen blocks retain object identity across appends.
const DocumentBlock = memo(MarkdownBlockView);

export function MarkdownStreamingText({ text, ranges }: {
  readonly text: string;
  readonly ranges: readonly MarkdownRevealRange[];
}): ReactElement {
  const { runs } = textNodeWithReveal(text, text, 0, ranges);
  return runs ? <MarkdownTextRuns runs={runs} /> : <>{text}</>;
}

const EMPTY_BLOCKS: readonly MarkdownBlock[] = [];

export interface MarkdownDocumentProps {
  readonly source?: string;
  readonly onRevealComplete?: () => void;
  readonly blocks?: readonly MarkdownBlock[];
  readonly onOpenFile?: (reference: MarkdownFileReference) => void;
  readonly workspaceDir?: string;
}

function MarkdownDocumentView({
  source = "",
  onRevealComplete,
  blocks,
  onOpenFile,
  workspaceDir,
}: MarkdownDocumentProps): ReactElement {
  const parsedBlocks = useMemo(
    () => (blocks !== undefined ? EMPTY_BLOCKS : parseMarkdownDocument(source, { workspaceDir }).blocks),
    [blocks, source, workspaceDir],
  );
  const renderedBlocks = blocks ?? parsedBlocks;
  return (
    <div
      data-webui-markdown="true"
      className="matrix-markdown webui-markdown"
      onAnimationEnd={(event) => {
        clearMarkdownRevealMarker(event);
        if (onRevealComplete && !event.currentTarget.querySelector("[data-webui-reply-reveal]")) onRevealComplete();
      }}
    >
      {renderedBlocks.map((block, index) => (
        <DocumentBlock
          key={markdownBlockKey(block, index)}
          block={block}
          onOpenFile={onOpenFile}
        />
      ))}
    </div>
  );
}

/** The single markdown content renderer shared by static and live surfaces. */
export const MarkdownDocument = memo(MarkdownDocumentView);

/** Makes file links in its subtree able to draw the media they point at. */
export function MarkdownWorkspaceFileUrlProvider({
  build,
  children,
}: {
  readonly build?: MarkdownWorkspaceFileUrlBuilder;
  readonly children: ReactNode;
}): ReactElement {
  return <MarkdownWorkspaceFileUrlContext.Provider value={build}>{children}</MarkdownWorkspaceFileUrlContext.Provider>;
}

/** Draws a file reference's media when the host can serve its bytes. */
export function MarkdownFileMedia({ path }: { readonly path: string }): ReactElement | null {
  return <MarkdownFileMediaView path={path} />;
}
