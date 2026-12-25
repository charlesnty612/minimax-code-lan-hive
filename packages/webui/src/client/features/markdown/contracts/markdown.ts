import type { MarkdownFileReference } from "./file-reference.js";

/** One reveal slot of the streaming fade: four staggered slots per commit. */
export type MarkdownRevealSlot = 0 | 1 | 2 | 3;

/** A text run with an optional streaming reveal slot. */
export interface MarkdownTextRun {
  readonly text: string;
  readonly reveal?: MarkdownRevealRange;
}

/** A source range that asks for the streaming reveal slot when rendered. */
export interface MarkdownRevealRange {
  readonly start: number;
  readonly end: number;
  readonly slot: MarkdownRevealSlot;
  /** Monotonic creation time of a live append, shared by all its carriers. */
  readonly startedAt?: number;
  /** Already committed in an earlier tree. May continue, but never start on remount. */
  readonly continued?: boolean;
}

export type MarkdownInlineMediaKind = "image" | "video" | "audio";

/** Builds the URL that serves one workspace file's bytes to the reader. */
export type MarkdownWorkspaceFileUrlBuilder = (path: string) => string;

export type MarkdownTableAlign = "left" | "center" | "right";

export interface MarkdownTextNode {
  readonly type: "text";
  readonly text: string;
  readonly runs?: readonly MarkdownTextRun[];
}

export type MarkdownInlineNode =
  | MarkdownTextNode
  | { readonly type: "strong"; readonly raw: string; readonly children: readonly MarkdownInlineNode[] }
  | { readonly type: "em"; readonly raw: string; readonly children: readonly MarkdownInlineNode[] }
  | {
      readonly type: "code";
      readonly raw: string;
      readonly text: string;
      readonly runs?: readonly MarkdownTextRun[];
      readonly fileReference?: MarkdownFileReference;
      readonly reveal?: MarkdownRevealRange;
    }
  | {
      readonly type: "link";
      readonly raw: string;
      readonly href: string;
      readonly children: readonly MarkdownInlineNode[];
      readonly fileReference?: MarkdownFileReference;
      readonly showFileIcon: boolean;
      readonly reveal?: MarkdownRevealRange;
    }
  | {
      readonly type: "file-literal";
      readonly raw: string;
      readonly text: string;
      readonly href: string;
      readonly fileReference?: MarkdownFileReference;
      readonly reveal?: MarkdownRevealRange;
    }
  | { readonly type: "image"; readonly raw: string; readonly href: string; readonly text: string; readonly mediaPath?: string }
  | { readonly type: "media"; readonly raw: string; readonly path: string }
  | {
      readonly type: "math";
      readonly raw: string;
      readonly tex: string;
      readonly display: boolean;
      readonly html?: string;
    }
  | { readonly type: "br"; readonly raw: string }
  | { readonly type: "fallback"; readonly raw: string; readonly text: string };

export interface MarkdownTableCell {
  readonly align?: MarkdownTableAlign;
  readonly content: readonly MarkdownInlineNode[];
}

export interface MarkdownListItem {
  readonly raw: string;
  readonly blocks: readonly MarkdownBlock[];
}

export interface MarkdownBlockBase {
  readonly raw: string;
  /** Absolute source offset when a live window built the block; stable render key. */
  readonly offset?: number;
}

/** Injected clock and deadline for one bounded slice of markdown work. */
export interface MarkdownParseBudget {
  readonly now: () => number;
  readonly deadline: number;
}

/** What a budgeted parse left unfinished, so the window can continue next frame. */
export interface MarkdownParseWork {
  truncated: boolean;
  highlightPending: boolean;
}

export type MarkdownBlock =
  | (MarkdownBlockBase & { readonly type: "paragraph"; readonly content: readonly MarkdownInlineNode[] })
  | (MarkdownBlockBase & { readonly type: "heading"; readonly depth: number; readonly content: readonly MarkdownInlineNode[] })
  | (MarkdownBlockBase & {
      readonly type: "code";
      readonly text: string;
      readonly lang?: string;
      readonly language?: string;
      readonly highlightedHtml?: string;
      /** The highlight overran this slice; show plain code until a later slice. */
      readonly highlightPending?: boolean;
      readonly gutter: readonly number[];
      readonly runs?: readonly MarkdownTextRun[];
    })
  | (MarkdownBlockBase & { readonly type: "math"; readonly enter?: boolean; readonly tex: string; readonly html?: string })
  | (MarkdownBlockBase & { readonly type: "mermaid"; readonly enter?: boolean; readonly text: string; readonly lang?: string })
  | (MarkdownBlockBase & {
      readonly type: "table";
      readonly align?: readonly (MarkdownTableAlign | undefined)[];
      readonly header: readonly MarkdownTableCell[];
      readonly rows: readonly (readonly MarkdownTableCell[])[];
    })
  | (MarkdownBlockBase & { readonly type: "blockquote"; readonly blocks: readonly MarkdownBlock[] })
  | (MarkdownBlockBase & { readonly type: "list"; readonly ordered: boolean; readonly items: readonly MarkdownListItem[] })
  | (MarkdownBlockBase & { readonly type: "hr" })
  | (MarkdownBlockBase & { readonly type: "space" })
  | (MarkdownBlockBase & { readonly type: "fallback"; readonly text: string })
  | (MarkdownBlockBase & { readonly type: "plain-text"; readonly text: string; readonly runs?: readonly MarkdownTextRun[] });

export interface MarkdownDocumentModel {
  readonly source: string;
  readonly blocks: readonly MarkdownBlock[];
}

/** The fence language words that select the Mermaid branch, compared lower-cased. */
const MARKDOWN_MERMAID_FENCE_LANGUAGES = new Set(["mermaid", "mmd"]);

/** Whether a fence's first language word names a Mermaid diagram. */
export function isMarkdownMermaidFence(language: string | undefined): boolean {
  return language !== undefined && MARKDOWN_MERMAID_FENCE_LANGUAGES.has(language.toLowerCase());
}

/** The stable React key of one markdown block: its source offset when known. */
export function markdownBlockKey(block: MarkdownBlock, index: number): string {
  return block.offset !== undefined ? `${block.type}@${block.offset}` : `${block.type}-${index}`;
}

/** Clears a finished reveal marker from the element that animated. */
export function clearMarkdownRevealMarker(event: { readonly target?: unknown }): void {
  const target = event.target as { hasAttribute?: (name: string) => boolean; removeAttribute?: (name: string) => void } | null | undefined;
  if (!target || typeof target.hasAttribute !== "function" || typeof target.removeAttribute !== "function") return;
  if (target.hasAttribute("data-webui-reply-reveal")) target.removeAttribute("data-webui-reply-reveal");
}
