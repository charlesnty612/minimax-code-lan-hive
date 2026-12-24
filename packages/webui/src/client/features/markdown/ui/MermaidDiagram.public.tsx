// Mermaid diagram rendering for markdown fences.
//
// The fence language words select the diagram branch; every failure —
// invalid syntax, an empty body, a thrown render, a hung render — falls back
// to the plain fence. Four deliberate choices carry the contract:
//
//   1. `mermaid` is loaded with a dynamic `import()` and never referenced
//      statically, so it stays out of the main chunk.
//   2. Rendering is imperative (`mermaid.render`), not declarative, so every
//      failure rejects and lands on the plain-fence fallback.
//   3. The component is split into a pure presentational block
//      (`MermaidDiagramBlock`) and a thin effectful wrapper
//      (`MermaidDiagram`), so the unit suite can render every state without
//      effects.
//   4. The rendered SVG is sanitized before injection and follows the app's
//      current theme, redrawing when that theme changes.

import { useEffect, useState, type ReactElement } from "react";

import { useWebuiBrowserCapabilities } from "../../../bindings/browser-capabilities.js";

/**
 * How long a single `mermaid.render` may take before the diagram is abandoned
 * for the plain-fence fallback. Generous on purpose: the browser suite renders
 * the real library on CI hardware, and a tight budget turns a slow machine
 * into a red build rather than a diagram.
 */
export const MERMAID_DIAGRAM_RENDER_TIMEOUT_MS = 10_000;

/* Theme ------------------------------------------------------------------ */

/** The two themes the app can be showing. */
export type MermaidDiagramTheme = "light" | "dark";

/**
 * The theme the app is currently showing.
 *
 * Read through the injected DOM adapter, not from `document`: the dependency
 * rules confine the ambient document to the platform layer. The adapter reads
 * the `dark` class the app's own appearance effect puts on the document
 * element — the theme the reader is looking at, including a preference of
 * "system" resolved at this moment.
 */
export function readMermaidDocumentTheme(
  readTheme: () => "dark" | "light",
): MermaidDiagramTheme {
  try {
    return readTheme();
  } catch {
    // No DOM (SSR, a Node test): light is the library's own default.
    return "light";
  }
}

/* Sanitization ----------------------------------------------------------- */

/**
 * Strip the markup that must never reach the DOM from a rendered diagram.
 *
 * Mermaid runs with `securityLevel: "strict"`, which is its own sanitizing
 * mode and the primary control: labels are escaped and the library emits no
 * scripts. This filter is the second layer, and it exists because the input
 * is model output and the rendered SVG is injected with
 * `dangerouslySetInnerHTML`. It is a conservative text filter, not a full HTML
 * sanitizer: it removes the constructs that can execute or embed foreign
 * documents, and leaves the drawing itself alone.
 *
 * What is deliberately kept: the `<style>` element the library emits, because
 * the diagram's class CSS lives there. The `@import` and off-page `url()`
 * rules below are the backstop for any future raw-CSS surface.
 */
export function sanitizeMermaidSvg(svg: string): string {
  return svg
    // Script elements, with their content.
    .replace(/<script\b[\s\S]*?<\/script\s*>/giu, "")
    .replace(/<script\b[^>]*\/?>/giu, "")
    // Foreign documents: <foreignObject> can carry arbitrary HTML.
    .replace(/<foreignObject\b[\s\S]*?<\/foreignObject\s*>/giu, "")
    .replace(/<foreignObject\b[^>]*\/?>/giu, "")
    // Frame-like embeds.
    .replace(/<(iframe|object|embed)\b[\s\S]*?<\/\1\s*>/giu, "")
    .replace(/<(iframe|object|embed)\b[^>]*\/?>/giu, "")
    // Event handler attributes (onload=, onclick=, …) in any spelling.
    .replace(/\son[a-z]+\s*=\s*"[^"]*"/giu, "")
    .replace(/\son[a-z]+\s*=\s*'[^']*'/giu, "")
    .replace(/\son[a-z]+\s*=\s*[^\s>]+/giu, "")
    // Script-ish URLs in href / xlink:href / src.
    .replace(/\s(xlink:href|href|src)\s*=\s*"\s*javascript:[^"]*"/giu, "")
    .replace(/\s(xlink:href|href|src)\s*=\s*'\s*javascript:[^']*'/giu, "")
    .replace(/\s(xlink:href|href|src)\s*=\s*javascript:[^\s>]*/giu, "")
    // CSS imports and off-page url() references. Fragment refs (`url(#…)` —
    // the arrowhead markers) and data: images are drawing, not fetches, and stay.
    .replace(/@import\b[^;{]*[;{]?/giu, "")
    .replace(/url\(\s*(['"]?)\s*(?:https?:|\/\/|data:text\/html)[^)'"]*\1\s*\)/giu, "none");
}

/* Rendering -------------------------------------------------------------- */

/** Mermaid is configured once per document; `initialize` is not cheap to repeat. */
let mermaidConfigured = false;

/** The theme the library was configured with, so a theme switch re-configures. */
let mermaidTheme: MermaidDiagramTheme | undefined;

/** Mermaid hands every render a DOM id; a monotonic counter keeps them unique. */
let diagramSequence = 0;

type MermaidModule = typeof import("mermaid");

async function loadMermaid(theme: MermaidDiagramTheme): Promise<MermaidModule> {
  const module = await import("mermaid");
  if (!mermaidConfigured || mermaidTheme !== theme) {
    // `startOnLoad: false` matters: the default scans the document for
    // `.mermaid` elements on import, which would race the first explicit
    // render. `htmlLabels: false` keeps the diagram pure SVG, and `theme`
    // uses the app's own theme so the baked palette follows the page.
    module.default.initialize({
      startOnLoad: false,
      securityLevel: "strict",
      htmlLabels: false,
      theme: theme === "dark" ? "dark" : "default",
    });
    mermaidConfigured = true;
    mermaidTheme = theme;
  }
  return module;
}

export interface MermaidRenderOptions {
  /**
   * Override for {@link MERMAID_DIAGRAM_RENDER_TIMEOUT_MS}. Exists so a test
   * can drive the timeout path with a real clock instead of faking one.
   */
  readonly timeoutMs?: number;
  /**
   * The theme to draw with. Defaults to `light`: this function is pure and
   * has no document to ask. The component passes the document's current theme
   * explicitly.
   */
  readonly theme?: MermaidDiagramTheme;
}

/**
 * A diagram body whose `@{img: '…'}` node image is not a `data:` URI.
 *
 * A remote value makes the library fetch the image over the network while it
 * renders, so such a body is refused before the library is imported.
 */
const REMOTE_IMAGE_IN_BODY = /@\{img\s*:\s*['"]\s*(?!data:)/u;

/**
 * Renders one Mermaid diagram body to an SVG string.
 *
 * Rejects rather than returning a fallback on every failure: an empty body, a
 * body that references a remote image, invalid syntax, a thrown render and a
 * render that outlives the timeout all end here.
 */
export async function renderMermaidSvg(text: string, options?: MermaidRenderOptions): Promise<string> {
  if (text.trim() === "") throw new Error("mermaid-diagram: empty diagram body");
  if (REMOTE_IMAGE_IN_BODY.test(text)) {
    throw new Error("mermaid-diagram: diagram body references a remote image");
  }
  const theme = options?.theme ?? "light";
  const mermaid = (await loadMermaid(theme)).default;
  diagramSequence += 1;
  const diagramId = `webui-mermaid-${diagramSequence}`;
  const timeoutMs = options?.timeoutMs ?? MERMAID_DIAGRAM_RENDER_TIMEOUT_MS;
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const result = await Promise.race([
      mermaid.render(diagramId, text),
      new Promise<never>((_resolve, reject) => {
        timer = setTimeout(
          () => reject(new Error(`mermaid-diagram: render timed out after ${timeoutMs}ms`)),
          timeoutMs,
        );
      }),
    ]);
    return sanitizeMermaidSvg(result.svg);
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
}

/** What the fence currently shows. See {@link MermaidDiagramBlock}. */
export type MermaidDiagramState =
  | { readonly status: "pending" }
  | { readonly status: "rendered"; readonly svg: string }
  | { readonly status: "failed" };

export interface MermaidDiagramBlockProps {
  readonly state: MermaidDiagramState;
  /** The fence body, verbatim. */
  readonly text: string;
  /** The fence tag as marked reported it, attributes included. */
  readonly lang: string | undefined;
}

/**
 * The fence's markup for each state, with no effect of its own:
 *
 *   pending — the `webui-mermaid` container holding the raw diagram text.
 *   rendered — the same container with Mermaid's SVG inside it.
 *   failed — the plain fence, byte for byte, with no gutter.
 */
export function MermaidDiagramBlock({ state, text, lang }: MermaidDiagramBlockProps): ReactElement {
  if (state.status === "rendered") {
    return (
      <div className="webui-mermaid" data-webui-mermaid-state="rendered" dangerouslySetInnerHTML={{ __html: state.svg }} />
    );
  }
  if (state.status === "failed") {
    return (
      <div className="webui-code-block">
        <pre>
          <code data-language={lang}>{text}</code>
        </pre>
      </div>
    );
  }
  return (
    <div className="webui-mermaid" data-webui-mermaid-state="pending">
      <pre>{text}</pre>
    </div>
  );
}

export interface MermaidDiagramProps {
  /** The fence body, verbatim. */
  readonly text: string;
  /** The fence tag as marked reported it, attributes included. */
  readonly lang: string | undefined;
}

/**
 * The effectful half: renders the diagram once per body and repaints the block
 * with the outcome. `cancelled` guards the state updates so a fence that
 * unmounts mid-render writes nothing. The dependencies are the body and the
 * theme: a re-render with the same text must not re-run the library, while a
 * theme switch must because the palette is baked into the SVG.
 */
export function MermaidDiagram({ text, lang }: MermaidDiagramProps): ReactElement {
  const [state, setState] = useState<MermaidDiagramState>({ status: "pending" });
  const { dom } = useWebuiBrowserCapabilities();
  const [theme, setTheme] = useState<MermaidDiagramTheme | undefined>(undefined);
  useEffect(() => dom.subscribeDocumentTheme(setTheme), [dom]);
  useEffect(() => {
    let cancelled = false;
    renderMermaidSvg(text, {
      theme: theme ?? readMermaidDocumentTheme(() => dom.readDocumentTheme()),
    })
      .then((svg) => {
        if (!cancelled) setState({ status: "rendered", svg });
      })
      .catch(() => {
        if (!cancelled) setState({ status: "failed" });
      });
    return () => {
      cancelled = true;
    };
  }, [dom, text, theme]);
  return <MermaidDiagramBlock state={state} text={text} lang={lang} />;
}
