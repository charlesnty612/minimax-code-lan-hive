// The WebUI motion inventory (ADR 0028 § Shared contracts).
//
// `scripts/check-webui-motion.mjs` compares every stylesheet duration and
// keyframe against this record; `scripts/coverage-review.mjs` derives its
// motion counts from it, and the motion gate test validates the ownership
// check against it. The validation data lives here as code, beside the gate
// that enforces it, rather than as a separate JSON document that could drift
// into a second copy.

const freezeEntries = (entries) => Object.freeze(entries.map((entry) => Object.freeze(entry)));

export const WEBUI_MOTION_INVENTORY = Object.freeze({
  families: Object.freeze({
    feedback: "a control answers pointer, hover, focus or press",
    surface: "a floating surface enters or leaves",
    disclosure: "a region opens, closes or resizes",
    loading: "work is in progress",
  }),
  tokens: Object.freeze({
    feedback: "120ms",
    surface: "180ms",
    disclosure: "160ms",
    loading: "1.2s",
    popupExit: "120ms",
  }),
  animationAssets: Object.freeze({
    "assets/lottie/streaming-rose-loader.json": Object.freeze({
      owner: "features/reply-stream/ui/ReplyActivityIndicator.public.tsx",
      renderer: "ui/feedback.tsx:WebuiLottie",
      reason: "Transcript-specific rose-loader art; playback lifecycle and reduced-motion policy are shared.",
    }),
  }),
  files: Object.freeze({
    "features/account/ui/account.css": Object.freeze({
      durations: freezeEntries([
        { value: "0.36s", family: "distinct", reason: "the approved sign-in success effect" },
      ]),
      keyframes: freezeEntries([
        { name: "signin-day-claimed", family: "distinct", reason: "the approved sign-in success effect" },
      ]),
    }),
    "features/transcript/ui/transcript-widgets.css": Object.freeze({
      durations: freezeEntries([]),
      keyframes: freezeEntries([]),
    }),
    "features/transcript/ui/transcript.css": Object.freeze({
      durations: freezeEntries([
        { value: "1.2s", family: "distinct", reason: "Transcript-specific turn-jump highlight" },
      ]),
      keyframes: freezeEntries([
        { name: "webui-turn-jump-flash", family: "distinct", reason: "Transcript-specific turn-jump highlight" },
      ]),
    }),
    "styles/dropdown.css": Object.freeze({
      durations: freezeEntries([]),
      keyframes: freezeEntries([
        { name: "webui-dropdown-in", family: "surface" },
        { name: "webui-dropdown-in-reverse", family: "surface" },
        { name: "webui-dropdown-out", family: "surface" },
        { name: "webui-dropdown-out-reverse", family: "surface" },
      ]),
    }),
    "styles/feedback.css": Object.freeze({
      durations: freezeEntries([]),
      keyframes: freezeEntries([
        { name: "webui-feedback-spin", family: "loading" },
      ]),
    }),
    "styles/index.css": Object.freeze({
      durations: freezeEntries([
        { value: "0.01ms", family: "distinct", reason: "central reduced-motion duration" },
      ]),
      keyframes: freezeEntries([]),
    }),
    "styles/markdown.css": Object.freeze({
      durations: freezeEntries([
        { value: "480ms", family: "distinct", reason: "New reply glyphs reach full opacity in 144ms while the blue-violet glow fades out." },
      ]),
      keyframes: freezeEntries([
        { name: "webui-markdown-reveal-fade", family: "surface" },
        { name: "webui-markdown-reveal-glow", family: "distinct", reason: "Staggered reply text fades in once and settles back to its inherited color without moving the glyphs." },
      ]),
    }),
    "styles/motion.css": Object.freeze({
      durations: freezeEntries([
        { value: "0s", family: "distinct", reason: "an empty range has no value transition to animate" },
      ]),
      keyframes: freezeEntries([
        { name: "webui-range-shine", family: "distinct", reason: "Slow, staggered highlights distinguish the highest depth from ordinary range stops." },
        { name: "webui-skeleton-pulse", family: "loading" },
        { name: "webui-motion-surface-enter", family: "surface" },
        { name: "webui-motion-surface-exit", family: "surface" },
        { name: "webui-motion-panel-expand", family: "surface" },
        { name: "webui-motion-panel-collapse", family: "surface" },
        { name: "webui-motion-panel-exit", family: "surface" },
      ]),
    }),
  }),
});
