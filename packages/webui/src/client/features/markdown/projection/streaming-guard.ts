// Hold a possibly incomplete renderer-owned asset tag until it can be
// classified. Literal examples inside Markdown code remain ordinary text.
const GUARDED_TAG_NAMES = ["deliver-assets", "deliver_assets", "image-gallery", "media"] as const;

/** Hides a trailing incomplete asset tag from the visible streaming source. */
export function visibleMarkdownStreamSource(source: string): string {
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
    if (GUARDED_TAG_NAMES.some((name) => name.startsWith(tail) || (tail.startsWith(name) && /^(?:\s|>|\/|$)/u.test(tail.slice(name.length))))) {
      return source.slice(0, index);
    }
  }
  return source;
}
