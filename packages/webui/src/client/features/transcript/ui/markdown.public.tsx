import { marked, type Token } from "marked";
import katex from "katex";
import { isMarkdownMermaidFence } from "../../markdown/contracts/markdown.js";
import { MermaidDiagram } from "../../markdown/ui/MermaidDiagram.public.js";
import { WebuiIconFileReference } from "../../../shell/icons.js";
import hljs from "highlight.js/lib/core";
import bash from "highlight.js/lib/languages/bash";
import c from "highlight.js/lib/languages/c";
import cpp from "highlight.js/lib/languages/cpp";
import css from "highlight.js/lib/languages/css";
import go from "highlight.js/lib/languages/go";
import java from "highlight.js/lib/languages/java";
import javascript from "highlight.js/lib/languages/javascript";
import json from "highlight.js/lib/languages/json";
import markdownLanguage from "highlight.js/lib/languages/markdown";
import python from "highlight.js/lib/languages/python";
import rust from "highlight.js/lib/languages/rust";
import typescript from "highlight.js/lib/languages/typescript";
import ini from "highlight.js/lib/languages/ini";
import xml from "highlight.js/lib/languages/xml";
import yaml from "highlight.js/lib/languages/yaml";
import {
  createElement,
  createContext,
  Fragment,
  memo,
  useContext,
  useEffect,
  useRef,
  useState,
  type CSSProperties,
  type ReactElement,
  type ReactNode,
} from "react";
import { parseMarkdownFileReference } from "../../markdown/contracts/file-reference.js";

// The same `highlight.js/lib/core` registration `components/workspace/WorkspacePanels.tsx`
// performs for the file viewer — the full `highlight.js` bundle is never
// imported, and `registerLanguage` is idempotent, so the two callers share one
// core instance.
const MARKDOWN_CODE_LANGUAGES = {
  bash,
  c,
  cpp,
  css,
  go,
  java,
  javascript,
  json,
  markdown: markdownLanguage,
  python,
  rust,
  toml: ini,
  typescript,
  xml,
  yaml,
} as const;

// The inline-code path rule: a path may contain directories, but a
// bare filename is a file reference only when its extension is recognized.
const INLINE_FILE_EXTENSIONS = new Set([
  "astro", "bash", "bat", "c", "cc", "cjs", "clj", "cljs", "cljc", "cmd", "cpp", "cs", "css", "cts", "cxx",
  "dart", "elm", "erl", "ex", "exs", "fish", "fs", "fsi", "fsx", "go", "gradle", "groovy", "h", "handlebars",
  "hbs", "hcl", "hh", "hpp", "hrl", "htm", "html", "java", "jl", "js", "json", "jsx", "kt", "kts", "less",
  "lua", "m", "mjs", "mm", "mts", "nim", "php", "pl", "pm", "proto", "ps1", "py", "pyi", "r", "rb", "rs",
  "sass", "scala", "scss", "sh", "sol", "sql", "svelte", "swift", "tf", "thrift", "toml", "ts", "tsx", "vb",
  "vbs", "vue", "xml", "yaml", "yml", "zig", "zsh",
]);
const INLINE_EXTENSIONLESS_FILE_NAMES = new Set([
  "cmakelists.txt", "dockerfile", "gemfile", "jenkinsfile", "makefile", "rakefile",
]);

function parseInlineFileReference(value: string, workspaceDir?: string): ReturnType<typeof parseMarkdownFileReference> {
  const reference = parseMarkdownFileReference(value, workspaceDir);
  if (!reference) return undefined;
  const name = reference.path.split("/").at(-1)?.toLowerCase() ?? "";
  const extension = name.split(".").at(-1) ?? "";
  const hasExtension = /\.[A-Za-z0-9][A-Za-z0-9._-]*$/u.test(name);
  return (hasExtension && (reference.path.includes("/") || INLINE_FILE_EXTENSIONS.has(extension) || webuiInlineMediaKind(name) !== undefined)) || INLINE_EXTENSIONLESS_FILE_NAMES.has(name)
    ? reference
    : undefined;
}
for (const [name, language] of Object.entries(MARKDOWN_CODE_LANGUAGES)) {
  if (!hljs.getLanguage(name)) hljs.registerLanguage(name, language);
}

/** The language word of a fence tag, or `undefined` when there is none. */
function codeFenceLanguage(lang: string | undefined): string | undefined {
  // marked keeps everything after the backticks, so a ```ts title="a.ts"``` fence
  // arrives as `ts title="a.ts"`.
  const name = lang?.trim().split(/\s+/u)[0];
  return name || undefined;
}

/** hljs markup for a fence body, or `undefined` to take the plain path. */
function highlightCodeFence(text: string, language: string | undefined): string | undefined {
  if (!language || !hljs.getLanguage(language)) return undefined;
  try {
    const value = hljs.highlight(text, { language, ignoreIllegals: true }).value;
    return value.length > 0 ? value : undefined;
  } catch {
    return undefined;
  }
}

/** The line numbers a fence body warrants, in document order. */
function codeFenceGutter(text: string): number[] {
  if (text.trim() === "") return [];
  const lines = text.endsWith("\n") ? text.slice(0, -1).split("\n") : text.split("\n");
  // SPEC-C C-2 asks for no gutter on a one-line body that ends without a
  // newline, so a single entry is not a gutter.
  return lines.length > 1 ? lines.map((_line, index) => index + 1) : [];
}

/**
 * Chinese characters and the punctuation that comes with them.
 *
 * Used to tell prose that merely contains dollars from a formula: a formula
 * is not written in Chinese, so a dollar-delimited run that carries Chinese
 * is prose.
 */
const WEBUI_MATH_CJK_PATTERN = /[\u3000-\u303f\u3400-\u4dbf\u4e00-\u9fff\uff00-\uffef]/u;

marked.use({
  extensions: [
    {
      name: "webuiMath",
      level: "inline",
      start(source) {
        const index = source.search(/\$\$?|\\\(/u);
        return index >= 0 ? index : undefined;
      },
      tokenizer(source) {
        const match = source.match(/^(\$\$?)([\s\S]+?)\1/u);
        if (!match) return undefined;
        const delimiter = match[1];
        const body = match[2];
        if (delimiter === undefined || body === undefined) return undefined;
        // A single dollar is inline math only. It cannot cross a line or
        // attach to a number, so ordinary prose such as "$5 and $10" stays
        // prose. Display math keeps the existing multiline behaviour.
        if (
          delimiter === "$" &&
          (body.includes("\n") || /^\d/u.test(body))
        )
          return undefined;
        // A run between two dollars that carries Chinese words is prose that
        // happens to contain dollars — a shell variable, a price, a stray
        // symbol. Read as math it swallowed the paragraph, and KaTeX then
        // complained about every Chinese character in it. Math is not written
        // in Chinese, so a body that carries it is not math.
        if (WEBUI_MATH_CJK_PATTERN.test(body)) return undefined;
        return {
          type: "webuiMath",
          raw: match[0],
          text: body,
          display: delimiter === "$$",
        } as Token & { readonly display: boolean };
      },
    },
    {
      // A narrow fallback for file references. Some stored
      // messages carry `[name](/absolute/workspace/path)` as literal text
      // instead of a Markdown link token; recognize that exact file-link
      // shape before marked's generic inline tokenizers.
      name: "webuiFileReference",
      level: "inline",
      start(source) {
        const index = source.search(/\[[^\]\n]+\]\((?:\/|[A-Za-z]:[\\/])/u);
        return index >= 0 ? index : undefined;
      },
      tokenizer(source) {
        const match = source.match(/^\[([^\]\n]+)\]\(([^)\n]+)\)/u);
        if (!match) return undefined;
        return { type: "webuiFileReference", raw: match[0], text: match[1], href: match[2] } as Token & { readonly text: string; readonly href: string };
      },
    },
  ],
});

export function isSafeWebuiMarkdownHref(href: string): boolean {
  const value = href.trim();
  if (value.startsWith("#")) return true;
  if (value.startsWith("//")) return false;
  if (/^(?:https?|mailto):/iu.test(value)) return true;
  return !/^[a-z][a-z\d+.-]*:/iu.test(value);
}

/**
 * The emoji a model writes in front of a file name it links to. The link draws
 * the code glyph, so this is only used to notice that the text already carries
 * the model's own emoji and suppress a second mark.
 */
function fileReferenceEmoji(extension: string | undefined): string {
  if (extension === "py") return "🐍";
  if (["svg", "png", "jpg", "jpeg", "gif", "webp", "avif"].includes(extension ?? "")) return "🖼️";
  if (["ts", "tsx", "js", "jsx", "mjs", "cjs"].includes(extension ?? "")) return "📘";
  return "📄";
}

/**
 * Serves the bytes of a workspace file to the reader. Absent when this reader
 * has no such transport, in which case a file link stays just a link.
 */
type WebuiWorkspaceFileUrlBuilder = (path: string) => string;

const WebuiWorkspaceFileUrlContext = createContext<WebuiWorkspaceFileUrlBuilder | undefined>(undefined);

/** Makes file links in its subtree able to draw the picture they point at. */
export function WebuiWorkspaceFileUrlProvider({ build, children }: { readonly build?: WebuiWorkspaceFileUrlBuilder; readonly children: ReactNode }): ReactElement {
  return <WebuiWorkspaceFileUrlContext.Provider value={build}>{children}</WebuiWorkspaceFileUrlContext.Provider>;
}

/** The formats a browser paints on its own, so the transcript can show them. */
type WebuiInlineMediaKind = "image" | "video" | "audio";

const WEBUI_INLINE_MEDIA_KINDS: Readonly<Record<string, WebuiInlineMediaKind>> = {
  png: "image", jpg: "image", jpeg: "image", gif: "image", webp: "image", avif: "image", bmp: "image", ico: "image",
  svg: "image", mp4: "video", webm: "video", ogv: "video", mov: "video",
  mp3: "audio", wav: "audio", ogg: "audio", m4a: "audio", aac: "audio", flac: "audio",
};

export function webuiInlineMediaKind(fileName: string): WebuiInlineMediaKind | undefined {
  const name = fileName.replace(/\\/gu, "/").split("/").at(-1) ?? fileName;
  if (!name.includes(".")) return undefined;
  return WEBUI_INLINE_MEDIA_KINDS[name.split(".").at(-1)?.toLowerCase() ?? ""];
}

/** Failed loads a picture tolerates before it gives up and leaves just the link. */
const MEDIA_LOAD_RETRY_LIMIT = 4;

/** The delay before retry number `failures`, so a burst does not hammer the route. */
const MEDIA_LOAD_RETRY_MS = 800;

function WebuiMessageFileMedia({ kind, path }: { readonly kind: WebuiInlineMediaKind; readonly path: string }): ReactElement | null {
  const build = useContext(WebuiWorkspaceFileUrlContext);
  const url = build?.(path) ?? "";
  // A picture mounts as soon as the turn names the file, which can happen
  // before the write lands: the first request then 404s and, without a retry,
  // that failure was permanent — the reader had to reload the whole page to see
  // a file that had existed a moment after it was first asked for. Each failure
  // re-mounts the element through `token`, a bounded number of times, so a file
  // that never appears costs a few requests and then reads as a plain link.
  const [failures, setFailures] = useState(0);
  const [token, setToken] = useState(0);
  const gaveUp = failures > MEDIA_LOAD_RETRY_LIMIT;
  const loadedPathRef = useRef(url);
  useEffect(() => {
    if (loadedPathRef.current === url) return;
    loadedPathRef.current = url;
    setFailures(0);
    setToken(0);
  }, [url]);
  useEffect(() => {
    if (failures === 0 || gaveUp) return;
    const timer = setTimeout(() => setToken((value) => value + 1), MEDIA_LOAD_RETRY_MS * failures);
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
 * path is not media or the host cannot serve bytes. Both the link in the prose
 * and the delivered-file row call this, so the decision lives in one place.
 */
export function WebuiFileMedia({ path }: { readonly path: string }): ReactElement | null {
  const kind = webuiInlineMediaKind(path);
  return kind ? <WebuiMessageFileMedia kind={kind} path={path} /> : null;
}

function fileReferenceAnchor(key: string, value: string, reference: NonNullable<ReturnType<typeof parseMarkdownFileReference>>, onOpenFile: (reference: NonNullable<ReturnType<typeof parseMarkdownFileReference>>) => void, showIcon = true): ReactElement {
  const name = reference.path.replace(/\\/gu, "/").split("/").at(-1) ?? reference.path;
  return <Fragment key={key}><a className="webui-message-file-link" href={value} title={reference.path} data-webui-file-reference={reference.path} onClick={(event) => { event.preventDefault(); onOpenFile(reference); }}>{showIcon ? <span aria-hidden="true"><WebuiIconFileReference /></span> : null}<span>{name}</span></a><WebuiFileMedia path={reference.path} /></Fragment>;
}

interface WebuiStreamRevealRange {
  readonly id: number;
  readonly start: number;
  readonly end: number;
}

interface ActiveWebuiStreamRevealRange extends WebuiStreamRevealRange {
  readonly expiresAt: number;
}

const NO_STREAM_REVEAL: readonly WebuiStreamRevealRange[] = [];

/** How long a freshly appended range stays marked; the fade itself is 180ms. */
export const WEBUI_STREAM_REVEAL_WINDOW_MS = 220;

function normalizeMarkdownSource(source: string): string {
  const fileBullet = /^(\s*(?:[-*+]\s+|\d+[.)]\s+)?[^\n]*?)\[([^\]\n]+)\]\s*\r?\n\s*\(((?:\/[^\r\n()]+)|(?:[A-Za-z]:[\\/][^\r\n()]+))\)[ \t]*(?:[—-][ \t]*([^\r\n]+)|\r?\n\s*[—-]\s*([^\r\n]+))?/gmu;
  return source.replace(fileBullet, (_match, prefix: string, name: string, path: string, inlineCaption?: string, nextLineCaption?: string) => `${prefix}[${name}](${path.trim()})${inlineCaption || nextLineCaption ? ` — ${(inlineCaption ?? nextLineCaption)?.trim()}` : ""}`);
}

function tokenStartsInContainer(
  tokens: readonly Token[] | undefined,
  container: string | undefined,
): number[] {
  let cursor = 0;
  return (tokens ?? []).map((token) => {
    const raw = typeof token.raw === "string" ? token.raw : "";
    const start = cursor;
    if (!raw) return start;
    if (container !== undefined) {
      const found = container.indexOf(raw, cursor);
      if (found >= 0) {
        cursor = found + raw.length;
        return found;
      }
    }
    cursor += raw.length;
    return start;
  });
}

function revealWholeText(
  text: string,
  rawStart: number,
  reveal: readonly WebuiStreamRevealRange[] | undefined,
): ReactNode {
  if (!reveal?.length || !text) return text;
  const rawEnd = rawStart + text.length;
  const range = reveal.find((item) => item.start < rawEnd && item.end > rawStart);
  if (!range) return text;
  return (
    <span
      key={`stream-${range.id}`}
      className="webui-markdown-stream-new"
      data-webui-markdown-stream="new"
    >
      {text}
    </span>
  );
}

function revealElement(element: ReactNode, key: string, start: number, length: number, reveal: readonly WebuiStreamRevealRange[] | undefined): ReactNode {
  const range = reveal?.find((item) => item.start < start + length && item.end > start);
  return range ? <span key={key} className="webui-markdown-stream-new" data-webui-markdown-stream="new">{element}</span> : element;
}

function revealInlineText(
  text: string,
  rawText: string,
  rawStart: number,
  reveal: readonly WebuiStreamRevealRange[] | undefined,
): ReactNode {
  if (!reveal?.length || !text) return text;
  if (rawText !== text) return revealWholeText(text, rawStart, reveal);
  const rawEnd = rawStart + rawText.length;
  const overlapping = reveal
    .filter((range) => range.start < rawEnd && range.end > rawStart)
    .sort((left, right) => left.start - right.start);
  if (overlapping.length === 0) return text;
  const parts: ReactNode[] = [];
  let consumed = 0;
  for (const range of overlapping) {
    const from = Math.max(0, range.start - rawStart);
    const to = Math.min(text.length, range.end - rawStart);
    if (to <= consumed) continue;
    const start = Math.max(consumed, from);
    if (start > consumed) parts.push(text.slice(consumed, start));
    parts.push(
      <span
        key={`stream-${range.id}`}
        className="webui-markdown-stream-new"
        data-webui-markdown-stream="new"
      >
        {text.slice(start, to)}
      </span>,
    );
    consumed = to;
  }
  if (consumed === 0) return text;
  if (consumed < text.length) parts.push(text.slice(consumed));
  return parts;
}

function inline(
  tokens: readonly Token[] | undefined,
  onOpenFile?: (reference: NonNullable<ReturnType<typeof parseMarkdownFileReference>>) => void,
  workspaceDir?: string,
  lexBareText = true,
  rawContainer?: string,
  baseOffset = 0,
  reveal?: readonly WebuiStreamRevealRange[],
): ReactNode[] {
  const starts = tokenStartsInContainer(tokens, rawContainer);
  return (tokens ?? []).map((token, index) => {
    const key = `${token.type}-${index}`;
    const raw = typeof token.raw === "string" ? token.raw : "";
    const tokenStart = baseOffset + (starts[index] ?? 0);
    if (token.type === "strong")
      return <strong key={key}>{inline(token.tokens, onOpenFile, workspaceDir, lexBareText, raw, tokenStart, reveal)}</strong>;
    if (token.type === "em")
      return <em key={key}>{inline(token.tokens, onOpenFile, workspaceDir, lexBareText, raw, tokenStart, reveal)}</em>;
    if (token.type === "codespan") {
      const reference = onOpenFile ? parseInlineFileReference(token.text, workspaceDir) : undefined;
      const contentStart = raw ? Math.max(0, raw.indexOf(token.text)) : 0;
      return reference
        ? revealElement(fileReferenceAnchor(key, token.text, reference, onOpenFile!), key, tokenStart, raw.length, reveal)
        : <code key={key}>{revealWholeText(token.text, tokenStart + contentStart, reveal)}</code>;
    }
    if (token.type === "webuiMath") {
      const math = token as Token & { readonly text: string; readonly display: boolean };
      try {
        return (
          <span
            key={key}
            className={math.display ? "webui-math webui-math-block" : "webui-math"}
            dangerouslySetInnerHTML={{ __html: katex.renderToString(math.text, { displayMode: math.display }) }}
          />
        );
      } catch {
        return <code key={key}>{math.raw}</code>;
      }
    }
    if (token.type === "link") {
      const fileReference = onOpenFile ? parseMarkdownFileReference(token.href, workspaceDir) : undefined;
      const extension = fileReference?.path.split("/").at(-1)?.split(".").at(-1)?.toLowerCase();
      const fileIcon = fileReferenceEmoji(extension);
      const previousToken = tokens?.[index - 1];
      const hasExistingIcon = previousToken?.type === "text" && (previousToken as Token & { readonly text: string }).text.trim() === fileIcon;
      return fileReference || isSafeWebuiMarkdownHref(token.href) ? (
        fileReference ? revealElement(fileReferenceAnchor(key, token.href, fileReference, onOpenFile!, !hasExistingIcon), key, tokenStart, raw.length, reveal) : <a key={key} href={token.href} rel="noreferrer">
          {/* The label was tokenized by marked already. Re-lexing it here would
              re-emit an autolink inside this anchor — `<a>` inside `<a>`. */}
          {inline(token.tokens, onOpenFile, workspaceDir, false, raw, tokenStart, reveal)}
        </a>
      ) : (
        <Fragment key={key}>{inline(token.tokens, onOpenFile, workspaceDir, lexBareText, raw, tokenStart, reveal)}</Fragment>
      );
    }
    if (token.type === "image") {
      const reference = parseMarkdownFileReference(token.href, workspaceDir);
      return reference
        ? <WebuiFileMedia key={key} path={reference.path} />
        : <Fragment key={key}>{token.text}</Fragment>;
    }
    if (token.type === "webuiFileReference") {
      const file = token as Token & { readonly text: string; readonly href: string };
      const reference = onOpenFile ? parseMarkdownFileReference(file.href, workspaceDir) : undefined;
      return reference
        ? revealElement(fileReferenceAnchor(key, file.href, reference, onOpenFile!), key, tokenStart, raw.length, reveal)
        : <span key={key}>{file.text}</span>;
    }
    if (token.type === "br") return <br key={key} />;
    if (token.type === "text") {
      if (token.tokens) return <Fragment key={key}>{inline(token.tokens, onOpenFile, workspaceDir, lexBareText, raw || token.text, tokenStart, reveal)}</Fragment>;
      // `marked.lexer` leaves inline children un-tokenized inside some list
      // and blockquote shapes. Tokenize that text here so links, code spans,
      // emphasis, math and the file-reference extension render the
      // same way regardless of their containing block.
      if (lexBareText) {
        const parsedInline = marked.Lexer.lexInline(token.text, marked.defaults);
        if (parsedInline.length !== 1 || parsedInline[0]?.type !== "text" || parsedInline[0]?.raw !== (token.raw ?? token.text))
          return <Fragment key={key}>{inline(parsedInline, onOpenFile, workspaceDir, false, token.text, tokenStart, reveal)}</Fragment>;
      }
      // Only explicit Markdown links and recognized inline
      // code spans to file references. Scanning prose here turns identifiers
      // such as SQL table names into false file links.
      const revealed = revealInlineText(token.text, raw || token.text, tokenStart, reveal);
      return revealed === token.text ? token.text : <Fragment key={key}>{revealed}</Fragment>;
    }
    return (
      <Fragment key={key}>
        {"text" in token && typeof token.text === "string"
          ? token.text
          : token.raw}
      </Fragment>
    );
  });
}

/**
 * What identifies one block for reuse: its kind and its source text.
 *
 * Two blocks with the same signature render to the same element, because the
 * renderer reads nothing else.
 */
function blockSignature(
  token: Token,
  start = 0,
  reveal?: readonly WebuiStreamRevealRange[],
): string {
  const base = `${token.type}\u0000${token.raw ?? ""}`;
  if (!reveal?.length) return base;
  const end = start + (token.raw?.length ?? 0);
  const hit = reveal.filter((range) => range.start < end && range.end > start);
  if (hit.length === 0) return base;
  return `${base}\u0000${hit
    .map((range) => `${range.id}:${Math.max(range.start, start) - start}:${Math.min(range.end, end) - start}`)
    .join(",")}`;
}

function blocks(
  tokens: readonly Token[] | undefined,
  onOpenFile?: (reference: NonNullable<ReturnType<typeof parseMarkdownFileReference>>) => void,
  workspaceDir?: string,
  reuse?: { readonly signatures: readonly string[]; readonly elements: readonly ReactNode[] },
  reveal?: readonly WebuiStreamRevealRange[],
  rawContainer?: string,
  baseOffset = 0,
): ReactNode[] {
  const starts = tokenStartsInContainer(tokens, rawContainer);
  return (tokens ?? []).map((token, index) => {
    const key = `${token.type}-${index}`;
    const raw = typeof token.raw === "string" ? token.raw : "";
    const tokenStart = baseOffset + (starts[index] ?? 0);
    // A block whose source text and kind are unchanged renders to the same
    // element, so the previous rendering is reused rather than rebuilt. The
    // reuse is what keeps a streamed answer affordable: the answer grows by
    // appending, so every block before the one being written is identical
    // between two frames, and re-rendering it cannot change the result.
    // The kind is part of the comparison because the same source text can be
    // a different kind of block once the surrounding text moves.
    const reused = reuse?.elements[index];
    if (reused !== undefined && reuse?.signatures[index] === blockSignature(token, tokenStart, reveal)) return reused;
    if (token.type === "paragraph")
      return <p key={key}>{inline(token.tokens, onOpenFile, workspaceDir, true, raw, tokenStart, reveal)}</p>;
    if (token.type === "heading")
      return createElement(`h${token.depth}`, { key }, ...inline(token.tokens, onOpenFile, workspaceDir, true, raw, tokenStart, reveal));
    if (token.type === "code" && token.lang?.toLowerCase() === "math") {
      try {
        return (
          <span
            key={key}
            className="webui-math webui-math-block"
            dangerouslySetInnerHTML={{
              __html: katex.renderToString(token.text, { displayMode: true }),
            }}
          />
        );
      } catch {
        return <pre key={key}>{token.text}</pre>;
      }
    }
    // Mermaid fences branch off before the generic code path: the diagram
    // renders to SVG through `MermaidDiagram`, and every failure there lands
    // back on the plain fence. `codeFenceLanguage` strips the tag's trailing
    // attributes, so `mermaid title="a.mmd"` is recognised the same as a
    // bare `mermaid` tag. No other fence is affected by this branch.
    if (token.type === "code" && isMarkdownMermaidFence(codeFenceLanguage(token.lang))) {
      return <MermaidDiagram key={key} text={token.text} lang={token.lang} />;
    }
    if (token.type === "code") {
      const language = codeFenceLanguage(token.lang);
      const highlighted = highlightCodeFence(token.text, language);
      const gutter = codeFenceGutter(token.text);
      return (
        <div key={key} className={gutter.length > 0 ? "webui-code-block webui-code-block--numbered" : "webui-code-block"}>
          {gutter.length > 0 ? (
            <ol className="webui-code-gutter" aria-hidden="true">
              {gutter.map((lineNumber) => (
                <li key={lineNumber}>{lineNumber}</li>
              ))}
            </ol>
          ) : null}
          <pre>
            <code
              className={highlighted === undefined ? undefined : `hljs language-${language}`}
              data-language={token.lang ?? undefined}
              {...(highlighted === undefined ? {} : { dangerouslySetInnerHTML: { __html: highlighted } })}
            >
              {highlighted === undefined ? token.text : undefined}
            </code>
          </pre>
        </div>
      );
    }
    if (token.type === "table") {
      type Align = "left" | "right" | "center" | null | undefined;
      const table = token as {
        header: Array<{ text: string; tokens?: Token[]; align?: Align }>;
        rows: Array<Array<{ text: string; tokens?: Token[]; align?: Align }>>;
        align?: Align[];
      };
      const cellAlign = (
        cell: { align?: Align },
        index: number,
      ): CSSProperties | undefined => {
        const value = cell.align ?? table.align?.[index];
        return value ? { textAlign: value } : undefined;
      };
      return (
        <div key={key} className="webui-table-shell">
          <table>
            <thead>
              <tr>
                {table.header.map((cell, index) => (
                  <th key={index} style={cellAlign(cell, index)}>
                    {inline(cell.tokens, onOpenFile, workspaceDir)}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {table.rows.map((row, rowIndex) => (
                <tr key={rowIndex}>
                  {row.map((cell, cellIndex) => (
                    <td key={cellIndex} style={cellAlign(cell, cellIndex)}>
                    {inline(cell.tokens, onOpenFile, workspaceDir)}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      );
    }
    if (token.type === "blockquote")
      return <blockquote key={key}>{blocks(token.tokens, onOpenFile, workspaceDir, undefined, reveal, raw, tokenStart)}</blockquote>;
    if (token.type === "list") {
      const items = token.items as Array<{ raw?: string; tokens: Token[] }>;
      let itemCursor = 0;
      const listItems = items.map((item, itemIndex) => {
        const itemRaw = item.raw ?? "";
        let itemLocalStart = itemCursor;
        if (itemRaw) {
          const found = raw.indexOf(itemRaw, itemCursor);
          if (found >= 0) {
            itemLocalStart = found;
            itemCursor = found + itemRaw.length;
          } else {
            itemCursor += itemRaw.length;
          }
        }
        const itemStart = tokenStart + itemLocalStart;
        return (
          <li key={itemIndex}>
            {blocks(item.tokens, onOpenFile, workspaceDir, undefined, reveal, itemRaw, itemStart)}
          </li>
        );
      });
      return token.ordered ? (
        <ol key={key}>{listItems}</ol>
      ) : (
        <ul key={key}>{listItems}</ul>
      );
    }
    if (token.type === "hr") return <hr key={key} />;
    if (token.type === "space") return <br key={key} />;
    if (token.type === "text") {
      const inlineTokens = token.tokens ?? marked.Lexer.lexInline(token.text, marked.defaults);
      return <p key={key}>{inline(inlineTokens, onOpenFile, workspaceDir, true, raw || token.text, tokenStart, reveal)}</p>;
    }
    return (
      <p key={key}>
        {"text" in token && typeof token.text === "string"
          ? token.text
          : token.raw}
      </p>
    );
  });
}

/**
 * The previous rendering of one answer, kept so the next one can reuse the
 * blocks that did not change.
 *
 * It belongs to the component instance rather than to the module: an answer
 * that leaves the transcript must take its elements with it.
 */
interface WebuiMarkdownBlockCache {
  readonly onOpenFile: WebuiMarkdownContentProps["onOpenFile"];
  readonly workspaceDir: string | undefined;
  readonly signatures: readonly string[];
  readonly elements: readonly ReactNode[];
}

interface WebuiMarkdownContentProps {
  readonly source: string;
  readonly onOpenFile?: (reference: NonNullable<ReturnType<typeof parseMarkdownFileReference>>) => void;
  readonly workspaceDir?: string;
  readonly reveal?: readonly WebuiStreamRevealRange[];
}

interface WebuiMarkdownViewProps extends WebuiMarkdownContentProps {
  readonly streaming?: boolean;
}

function WebuiMarkdownView({
  source,
  onOpenFile,
  workspaceDir,
  reveal = NO_STREAM_REVEAL,
}: WebuiMarkdownContentProps): ReactElement {
  const cacheRef = useRef<WebuiMarkdownBlockCache>();
  let tokens: Token[];
  let normalizedSource: string;
  try {
    normalizedSource = normalizeMarkdownSource(source);
    tokens = marked.lexer(normalizedSource);
  } catch {
    normalizedSource = source;
    tokens = [{ type: "text", raw: source, text: source }];
  }
  // The cache only applies to the same reader: a different file-reference
  // handler or workspace changes what a block renders to.
  const cache = cacheRef.current;
  const reusable =
    cache && cache.onOpenFile === onOpenFile && cache.workspaceDir === workspaceDir
      ? cache
      : undefined;
  const starts = tokenStartsInContainer(tokens, normalizedSource);
  const signatures = tokens.map((token, index) =>
    blockSignature(token, starts[index] ?? 0, reveal),
  );
  const elements = blocks(tokens, onOpenFile, workspaceDir, reusable, reveal, normalizedSource);
  cacheRef.current = { onOpenFile, workspaceDir, signatures, elements };
  return (
    <div data-webui-markdown="true" className="matrix-markdown webui-markdown">
      {elements}
    </div>
  );
}

const WebuiMarkdownContent = memo(
  WebuiMarkdownView,
  (previous, next) =>
    previous.source === next.source &&
    previous.workspaceDir === next.workspaceDir &&
    previous.onOpenFile === next.onOpenFile &&
    previous.reveal === next.reveal,
);

export const WebuiStreamInterruptedContext = createContext(false);
export const WebuiStreamResumeTextContext = createContext<readonly string[]>([]);
export const WebuiStreamFinishContext = createContext<{ readonly expiresAt: number; readonly previous: readonly string[] } | undefined>(undefined);

// Hold a possibly incomplete renderer-owned asset tag until it can be
// classified. Literal examples inside Markdown code remain ordinary text.
function visibleStreamSource(source: string): string {
  const names = ["deliver-assets", "deliver_assets", "image-gallery", "media"];
  let fence = 0;
  for (let index = 0; index < source.length; index += 1) {
    if (source[index] === "`" && source[index - 1] !== "\\") {
      let end = index;
      while (source[end] === "`") end += 1;
      const count = end - index;
      if (fence === 0) fence = count;
      else if (fence === count) fence = 0;
      index = end - 1;
      continue;
    }
    if (fence !== 0 || source[index] !== "<" || source[index - 1] === "\\") continue;
    const tail = source.slice(index + 1, index + 16).toLowerCase();
    if (names.some((name) => name.startsWith(tail) || (tail.startsWith(name) && /^(?:\s|>|\/|$)/u.test(tail.slice(name.length))))) {
      return source.slice(0, index);
    }
  }
  return source;
}

export const WebuiMarkdown = memo(function WebuiMarkdown({ streaming = false, ...props }: WebuiMarkdownViewProps): ReactElement {
  const interrupted = useContext(WebuiStreamInterruptedContext);
  const resumedText = useContext(WebuiStreamResumeTextContext);
  const finish = useContext(WebuiStreamFinishContext);
  const targetSource = streaming ? visibleStreamSource(props.source) : props.source;
  const finishing = !streaming && !interrupted && finish !== undefined && Date.now() < finish.expiresAt;
  const priorText = finishing ? finish.previous : resumedText;
  const resumePrefix = priorText.map((text) => visibleStreamSource(text).trim()).filter((text) => text && targetSource.startsWith(text)).sort((a, b) => b.length - a.length)[0] ?? "";
  const initialSource = (streaming || finishing) && typeof window !== "undefined" ? resumePrefix : targetSource;
  const [paintedSource, setPaintedSource] = useState(initialSource);
  const [revealRanges, setRevealRanges] =
    useState<readonly WebuiStreamRevealRange[]>(NO_STREAM_REVEAL);
  const paintedSourceRef = useRef(initialSource);
  const wasStreaming = useRef(streaming || finishing);
  const revealRangesRef = useRef<readonly ActiveWebuiStreamRevealRange[]>([]);
  const latestSource = useRef(targetSource);
  const pendingFrame = useRef<number>();
  const revealCleanupTimer = useRef<ReturnType<typeof setTimeout>>();
  const nextRevealId = useRef(0);
  latestSource.current = targetSource;

  function clearReveal(): void {
    if (revealCleanupTimer.current !== undefined) {
      clearTimeout(revealCleanupTimer.current);
      revealCleanupTimer.current = undefined;
    }
    if (revealRangesRef.current.length > 0) {
      revealRangesRef.current = [];
      setRevealRanges(NO_STREAM_REVEAL);
    }
  }

  function scheduleRevealCleanup(): void {
    if (revealCleanupTimer.current !== undefined) {
      clearTimeout(revealCleanupTimer.current);
      revealCleanupTimer.current = undefined;
    }
    if (revealRangesRef.current.length === 0) return;
    const nextExpiry = Math.min(
      ...revealRangesRef.current.map((range) => range.expiresAt),
    );
    revealCleanupTimer.current = setTimeout(() => {
      revealCleanupTimer.current = undefined;
      pruneExpiredReveal();
    }, Math.max(0, nextExpiry - Date.now()) + 20);
  }

  function pruneExpiredReveal(): void {
    const remaining = revealRangesRef.current.filter(
      (range) => range.expiresAt > Date.now(),
    );
    if (remaining.length === revealRangesRef.current.length) return;
    revealRangesRef.current = remaining;
    setRevealRanges(remaining.length > 0 ? remaining : NO_STREAM_REVEAL);
    scheduleRevealCleanup();
  }

  function commitSource(next: string, isStreaming: boolean): void {
    const previous = paintedSourceRef.current;
    paintedSourceRef.current = next;
    setPaintedSource(next);
    if (!isStreaming) {
      clearReveal();
      return;
    }
    const previousNormalized = normalizeMarkdownSource(previous);
    const nextNormalized = normalizeMarkdownSource(next);
    if (
      !nextNormalized.startsWith(previousNormalized) ||
      nextNormalized.length <= previousNormalized.length
    ) {
      clearReveal();
      return;
    }
    const now = Date.now();
    const nextRanges: readonly ActiveWebuiStreamRevealRange[] = [
      ...revealRangesRef.current.filter((range) => range.expiresAt > now),
      {
        id: (nextRevealId.current += 1),
        start: previousNormalized.length,
        end: nextNormalized.length,
        expiresAt: now + WEBUI_STREAM_REVEAL_WINDOW_MS,
      },
    ];
    revealRangesRef.current = nextRanges;
    setRevealRanges(nextRanges);
    scheduleRevealCleanup();
  }

  useEffect(() => {
    if (!streaming) {
      if (pendingFrame.current !== undefined) cancelAnimationFrame(pendingFrame.current);
      pendingFrame.current = undefined;
      // Normal completion can arrive before the last scheduled paint. Keep its
      // reveal alive; a user stop instead settles immediately.
      if (wasStreaming.current && !interrupted) {
        if (targetSource !== paintedSourceRef.current) commitSource(targetSource, true);
      } else {
        commitSource(targetSource, false);
      }
    } else if (pendingFrame.current === undefined) {
      // 同一绘制机会内合并网络分片；新分片不重置待执行帧，持续输出也不会饿死渲染。
      pendingFrame.current = requestAnimationFrame(() => {
        pendingFrame.current = undefined;
        commitSource(latestSource.current, true);
      });
    }
    wasStreaming.current = streaming;
  }, [targetSource, streaming, interrupted]);
  useEffect(() => () => {
    if (pendingFrame.current !== undefined) cancelAnimationFrame(pendingFrame.current);
    pendingFrame.current = undefined;
    if (revealCleanupTimer.current !== undefined) clearTimeout(revealCleanupTimer.current);
    revealCleanupTimer.current = undefined;
  }, []);
  // 完成、替换和截断立即显示权威文本，不等待下一次绘制。
  const canPaint = targetSource.startsWith(paintedSource) && !interrupted;
  const source = canPaint && (streaming || wasStreaming.current) ? paintedSource : targetSource;
  const reveal = canPaint ? revealRanges : NO_STREAM_REVEAL;
  return <WebuiMarkdownContent {...props} source={source} reveal={reveal} />;
});
