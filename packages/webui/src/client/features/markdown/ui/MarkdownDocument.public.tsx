import { memo, useMemo, type ReactElement, type ReactNode } from "react";
import type { MarkdownBlock, MarkdownInlineMediaKind, MarkdownRevealRange, MarkdownWorkspaceFileUrlBuilder } from "../contracts/markdown.js";
import type { MarkdownFileReference } from "../contracts/file-reference.js";
import { markdownInlineMediaKind as resolveMarkdownInlineMediaKind } from "../projection/media.js";
import { parseMarkdownDocument } from "../projection/parse-document.js";
import { MarkdownBlockView } from "./MarkdownBlockView.js";
import {
  MarkdownFileMedia as MarkdownFileMediaView,
  MarkdownWorkspaceFileUrlContext,
} from "./MarkdownMedia.js";

const EMPTY_BLOCKS: readonly MarkdownBlock[] = [];

export interface MarkdownDocumentProps {
  readonly source?: string;
  readonly blocks?: readonly MarkdownBlock[];
  readonly onOpenFile?: (reference: MarkdownFileReference) => void;
  readonly workspaceDir?: string;
  /** Pending reveal ranges addressed in `source`, when parsing a live source. */
  readonly revealRuns?: readonly MarkdownRevealRange[];
}

function MarkdownDocumentView({
  source = "",
  blocks,
  onOpenFile,
  workspaceDir,
  revealRuns,
}: MarkdownDocumentProps): ReactElement {
  const parsedBlocks = useMemo(
    () => (blocks !== undefined ? EMPTY_BLOCKS : parseMarkdownDocument(source, { workspaceDir, revealRuns }).blocks),
    [blocks, source, workspaceDir, revealRuns],
  );
  const renderedBlocks = blocks ?? parsedBlocks;
  return (
    <div data-webui-markdown="true" className="matrix-markdown webui-markdown">
      {renderedBlocks.map((block, index) => (
        <MarkdownBlockView
          key={`${block.type}-${index}`}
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

/** Which inline media kind a file name selects by extension. */
export function markdownInlineMediaKind(fileName: string): MarkdownInlineMediaKind | undefined {
  return resolveMarkdownInlineMediaKind(fileName);
}
