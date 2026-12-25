import { Fragment, useLayoutEffect, useRef, type ReactElement, type ReactNode } from "react";
import type { MarkdownInlineNode, MarkdownRevealRange, MarkdownTextRun } from "../contracts/markdown.js";
import type { MarkdownFileReference } from "../contracts/file-reference.js";
import { WebuiIconFileReference } from "../../../shell/icons.js";
import { isSafeMarkdownHref } from "../projection/inline-rules.js";
import { MarkdownFileMedia } from "./MarkdownMedia.js";

// Read CSS animations once per parent after the commit. Looking them up on
// each glyph separately forces repeated style work for large appends.
const changedParents = new Set<Element>();
function alignRevealTimes(): void {
  const animations = Array.from(changedParents, (parent) => parent.getAnimations({ subtree: true })).flat();
  changedParents.clear();
  for (const animation of animations) {
    const target = (animation.effect as KeyframeEffect | null)?.target;
    const time = target?.getAttribute("data-webui-reply-reveal");
    if (time != null && animation.startTime !== Number(time)) animation.startTime = Number(time);
  }
}

function RevealRun({ range, children }: { range: MarkdownRevealRange; children: ReactNode }): ReactElement {
  const span = useRef<HTMLSpanElement>(null);
  const { startedAt } = range;
  useLayoutEffect(() => {
    const parent = span.current?.parentElement;
    if (!parent) return;
    if (!changedParents.size) queueMicrotask(alignRevealTimes);
    changedParents.add(parent);
  }, [startedAt]);
  return <span ref={span} data-webui-reply-run="true" data-webui-reply-reveal={startedAt}>{children}</span>;
}

/** Renders text runs; only runs carrying a timestamp animate. */
export function MarkdownTextRuns({ runs, renderText }: {
  readonly runs: readonly MarkdownTextRun[];
  readonly renderText?: (text: string) => ReactNode;
}): ReactElement {
  let offset = 0;
  return (
    <>
      {runs.map((run) => {
        // Older runs merge as they settle. Their siblings keep the same key.
        const start = offset;
        offset += run.text.length;
        const content = renderText ? renderText(run.text) : run.text;
        return run.reveal !== undefined
          ? <RevealRun key={start} range={run.reveal}>{content}</RevealRun>
          : <Fragment key={start}>{content}</Fragment>;
      })}
    </>
  );
}

interface MarkdownInlineViewProps {
  readonly nodes: readonly MarkdownInlineNode[];
  readonly onOpenFile?: (reference: MarkdownFileReference) => void;
}

function fileReferenceAnchor(
  key: string,
  href: string,
  reference: MarkdownFileReference,
  onOpenFile: (reference: MarkdownFileReference) => void,
  showIcon: boolean,
  reveal?: MarkdownRevealRange,
): ReactElement {
  const name = reference.path.replace(/\\/gu, "/").split("/").at(-1) ?? reference.path;
  const content = (
    <>
      <a
        className="webui-message-file-link"
        href={href}
        title={reference.path}
        data-webui-file-reference={reference.path}
        onClick={(event) => { event.preventDefault(); onOpenFile(reference); }}
      >
        {showIcon ? <span aria-hidden="true"><WebuiIconFileReference /></span> : null}
        <span>{name}</span>
      </a>
      <MarkdownFileMedia path={reference.path} />
    </>
  );
  return reveal !== undefined
    ? <RevealRun key={key} range={reveal}>{content}</RevealRun>
    : <Fragment key={key}>{content}</Fragment>;
}

function renderInlineNode(
  node: MarkdownInlineNode,
  key: string,
  onOpenFile?: (reference: MarkdownFileReference) => void,
): ReactNode {
  if (node.type === "text") {
    return (
      <Fragment key={key}>
        {node.runs ? <MarkdownTextRuns runs={node.runs} /> : node.text}
      </Fragment>
    );
  }
  if (node.type === "strong") {
    return (
      <strong key={key}>
        <MarkdownInlineView nodes={node.children} onOpenFile={onOpenFile} />
      </strong>
    );
  }
  if (node.type === "em") {
    return (
      <em key={key}>
        <MarkdownInlineView nodes={node.children} onOpenFile={onOpenFile} />
      </em>
    );
  }
  if (node.type === "code") {
    if (node.fileReference && onOpenFile) {
      return fileReferenceAnchor(key, node.text, node.fileReference, onOpenFile, true, node.reveal);
    }
    return (
      <code key={key}>
        {node.runs ? <MarkdownTextRuns runs={node.runs} /> : node.text}
      </code>
    );
  }
  if (node.type === "link") {
    if (node.fileReference && onOpenFile) {
      return fileReferenceAnchor(key, node.href, node.fileReference, onOpenFile, node.showFileIcon, node.reveal);
    }
    if (isSafeMarkdownHref(node.href)) {
      return (
        <a key={key} href={node.href} rel="noreferrer">
          {/* The label was tokenized by marked already. Re-lexing it here would
              re-emit an autolink inside this anchor — `<a>` inside `<a>`. */}
          <MarkdownInlineView nodes={node.children} onOpenFile={onOpenFile} />
        </a>
      );
    }
    return (
      <Fragment key={key}>
        <MarkdownInlineView nodes={node.children} onOpenFile={onOpenFile} />
      </Fragment>
    );
  }
  if (node.type === "file-literal") {
    if (node.fileReference && onOpenFile) {
      return fileReferenceAnchor(key, node.href, node.fileReference, onOpenFile, true, node.reveal);
    }
    return <Fragment key={key}>{node.text}</Fragment>;
  }
  if (node.type === "image") {
    return node.mediaPath
      ? <MarkdownFileMedia key={key} path={node.mediaPath} />
      : <Fragment key={key}>{node.text}</Fragment>;
  }
  if (node.type === "media") {
    return <MarkdownFileMedia key={key} path={node.path} />;
  }
  if (node.type === "math") {
    if (node.html === undefined) return <code key={key}>{node.raw}</code>;
    return (
      <span
        key={key}
        className={node.display ? "webui-math webui-math-block" : "webui-math"}
        dangerouslySetInnerHTML={{ __html: node.html }}
      />
    );
  }
  if (node.type === "br") return <br key={key} />;
  return <Fragment key={key}>{node.text}</Fragment>;
}

/** Renders one inline node list inside a markdown block. */
export function MarkdownInlineView({ nodes, onOpenFile }: MarkdownInlineViewProps): ReactElement {
  return (
    <>
      {nodes.map((node, index) => renderInlineNode(node, `inline-${index}`, onOpenFile))}
    </>
  );
}
