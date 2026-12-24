import { createContext, useContext, useEffect, useRef, useState, type ReactElement } from "react";
import type { MarkdownInlineMediaKind, MarkdownWorkspaceFileUrlBuilder } from "../contracts/markdown.js";
import {
  MARKDOWN_MEDIA_LOAD_RETRY_LIMIT,
  MARKDOWN_MEDIA_LOAD_RETRY_MS,
  markdownInlineMediaKind as resolveMediaKind,
} from "../projection/media.js";

/** The single presentation context markdown retains: file bytes for media. */
export const MarkdownWorkspaceFileUrlContext = createContext<MarkdownWorkspaceFileUrlBuilder | undefined>(undefined);

interface MarkdownMessageFileMediaProps {
  readonly kind: MarkdownInlineMediaKind;
  readonly path: string;
}

function MarkdownMessageFileMedia({ kind, path }: MarkdownMessageFileMediaProps): ReactElement | null {
  const build = useContext(MarkdownWorkspaceFileUrlContext);
  const url = build?.(path) ?? "";
  // A picture mounts as soon as the turn names the file, which can happen
  // before the write lands: the first request then 404s and, without a retry,
  // that failure was permanent — the reader had to reload the whole page to see
  // a file that had existed a moment after it was first asked for. Each failure
  // re-mounts the element through `token`, a bounded number of times, so a file
  // that never appears costs a few requests and then reads as a plain link.
  const [failures, setFailures] = useState(0);
  const [token, setToken] = useState(0);
  const gaveUp = failures > MARKDOWN_MEDIA_LOAD_RETRY_LIMIT;
  const loadedPathRef = useRef(url);
  useEffect(() => {
    if (loadedPathRef.current === url) return;
    loadedPathRef.current = url;
    setFailures(0);
    setToken(0);
  }, [url]);
  useEffect(() => {
    if (failures === 0 || gaveUp) return;
    const timer = setTimeout(() => setToken((value) => value + 1), MARKDOWN_MEDIA_LOAD_RETRY_MS * failures);
    return () => clearTimeout(timer);
  }, [failures, gaveUp]);
  if (!url || gaveUp) return null;
  const name = path.replace(/\\/gu, "/").split("/").at(-1) ?? path;
  const retry = () => setFailures((value) => value + 1);
  // Deliberately not lazy: before the bytes arrive an image has no intrinsic
  // size, so a lazy one lays out at zero height and the viewport check never
  // fires — it would wait for a size it can only get by loading.
  return (
    <span className="webui-message-file-media" data-webui-file-media={kind} data-webui-file-media-attempt={failures}>
      {kind === "video"
        ? <video key={token} src={url} aria-label={name} controls playsInline preload="metadata" onError={retry} />
        : kind === "audio"
          ? <audio key={token} src={url} aria-label={name} controls preload="metadata" onError={retry} />
          : <img key={token} src={url} alt={name} decoding="async" onError={retry} />}
    </span>
  );
}

/**
 * Draws the picture or clip a file reference points at, or nothing when the
 * path is not media or the host cannot serve bytes.
 */
export function MarkdownFileMedia({ path }: { readonly path: string }): ReactElement | null {
  const kind = resolveMediaKind(path);
  return kind ? <MarkdownMessageFileMedia kind={kind} path={path} /> : null;
}
