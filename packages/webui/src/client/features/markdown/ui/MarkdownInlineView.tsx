import { Fragment, type ReactElement, type ReactNode } from "react";
import type { MarkdownInlineNode, MarkdownTextRun } from "../contracts/markdown.js";
import type { MarkdownFileReference } from "../contracts/file-reference.js";
import { WebuiIconFileReference } from "../../../shell/icons.js";
import { isSafeMarkdownHref } from "../projection/inline-rules.js";
import { MarkdownFileMedia } from "./MarkdownMedia.js";

/** Renders text runs; only runs carrying a reveal slot animate. */
export function MarkdownTextRuns({ runs }: { readonly runs: readonly MarkdownTextRun[] }): ReactElement {
  return (
    <>
      {runs.map((run, index) =>
        run.reveal !== undefined
          ? (
              <span
                key={`run-${index}`}
                data-webui-reply-run="true"
                data-webui-reply-reveal={run.reveal}
              >
                {run.text}
              </span>
            )
          : <Fragment key={`run-${index}`}>{run.text}</Fragment>,
      )}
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
  reveal?: 0 | 1 | 2 | 3,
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
    ? <span key={key} data-webui-reply-run="true" data-webui-reply-reveal={reveal}>{content}</span>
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
