import type { MarkdownInlineMediaKind } from "../contracts/markdown.js";

const MARKDOWN_INLINE_MEDIA_KINDS: Readonly<Record<string, MarkdownInlineMediaKind>> = {
  png: "image", jpg: "image", jpeg: "image", gif: "image", webp: "image", avif: "image", bmp: "image", ico: "image",
  svg: "image", mp4: "video", webm: "video", ogv: "video", mov: "video",
  mp3: "audio", wav: "audio", ogg: "audio", m4a: "audio", aac: "audio", flac: "audio",
};

/** Failed loads a picture tolerates before it gives up and leaves just the link. */
export const MARKDOWN_MEDIA_LOAD_RETRY_LIMIT = 4;

/** The delay before retry number `failures`, so a burst does not hammer the route. */
export const MARKDOWN_MEDIA_LOAD_RETRY_MS = 800;

/** Which inline media element a file name asks for, decided by its extension. */
export function markdownInlineMediaKind(fileName: string): MarkdownInlineMediaKind | undefined {
  const name = fileName.replace(/\\/gu, "/").split("/").at(-1) ?? fileName;
  if (!name.includes(".")) return undefined;
  return MARKDOWN_INLINE_MEDIA_KINDS[name.split(".").at(-1)?.toLowerCase() ?? ""];
}
