# Reply-stream real-service checks

These checks need a rebuilt client served by a running service (or a fresh browser-suite run
against the rebuilt bundle). The built-client gate and its absolute 50 ms application budget live
in [`browser-suite.md`](browser-suite.md); the tables below add the stricter live-service comparison
and the reveal, rhythm and regression criteria. The behavior being checked is owned by
[`../client/transcript-rendering.md`](../client/transcript-rendering.md#streaming-reveal).

## Preconditions

- Build the client and server bundles from the current branch (`pnpm build:webui`). A service still
  serving an older `dist-webui` bundle cannot exercise the rebuilt renderer.
- Restart the service and open a session with a live model turn in a Chromium build whose
  `PerformanceObserver` supports `longtask` (and `long-animation-frame` where available).
- Keep machine, browser version, viewport and any CPU throttling identical between compared runs.
  Evidence from a different condition is not comparable.
- The browser specs use the deterministic in-page transport; measure the real service separately
  when the claim is about the served application.

## Render latency and script budgets

Primary latency runs from the start of one commit (rAF callback, or the same-task idle commit) until
new text is written to the DOM and that paint completes. Frame arrival to commit start is the
separate secondary metric, queued waiting rather than render work.

| Check | Pass criterion | How to observe |
| --- | --- | --- |
| Commit-to-DOM-and-paint latency (primary) | p95 ≤ 16.7 ms | Performance marks/trace around commit and paint during a streamed reply |
| Frame arrival → commit start (secondary) | p95 ≤ 16.7 ms, at most one refresh cycle | Arrival timestamp of queued frames compared with commit start |
| Per-frame script time | p95 ≤ 4 ms; long replies and replies with code blocks ≤ 8 ms | Scripting/commit marks per frame in a Performance profile |
| Long tasks while streaming | 0 long tasks > 50 ms across the whole reply | `PerformanceObserver({ type: "longtask" })` |
| 50-frame burst in one task | The burst coalesces into one commit; no character is lost; overflow is finalized without waiting for structure or highlighting; no long task > 50 ms | Synthetic burst harness/fake-clock unit tests plus a browser run |
| Active-block-only rendering | Per-frame renders touch only the active answer block; shell, other turn rows, settled blocks and process summary do not re-render on answer append | React Profiler (test-injected) or render-commit marks |
| Slice carry-over | Markdown parse, highlighting and settlement stop at the frame budget and resume next frame without lifting character latency or breaking the frozen-prefix rule | Marks and the slicing unit tests; the degradation ladder below applies in order when a budget is missed |

If a budget is missed, apply the degradation ladder rather than raising the target: plain-text
finalization for the frame with structural/highlight upgrade later; whole-block plain text for a
block past the window; skip reveal under a 50-frame burst; slice highlighting; finalize on
reduced-motion, interrupt or completion; leave collapsed content unmounted.

## Reveal animation rhythm

For the timing and allocation rules see
[the streaming reveal contract](../client/transcript-rendering.md#streaming-reveal).

- Inspect the text of the new `[data-webui-reply-reveal]` nodes after a frozen prefix. Sample successive frames for intermediate opacity and a fading shadow. Check that appending another batch does not restart the first one. A marker elsewhere in the answer is insufficient.
- Force a budget fallback and a structural upgrade during an append. The original glyph must keep increasing in opacity through both changes. Check the same behavior with a file delivery, including a partial asset tag.
- Code-fence text animates by run, but fence lines and the line-number gutter do not; a highlighting
  upgrade after a line completes neither resets opacity nor replays earlier runs. A live fence over the
  slice budget stays escaped plain text until a later slice can highlight the whole block at once
  (cache hits for the exact fence body are free); highlighting is never split per line, so multi-line
  tokens such as block comments and template literals keep their state, and the settled static render
  highlights the whole fence.
- Tool row labels and expanded tool detail text (input/result/error) share the same budgeted
  reveal rather than being excluded from it; text that already existed when a collapsed detail
  first expands is registered as settled, so only later growth reveals.
- Math, Mermaid and delivered asset cards fade in once as a whole block rather than per character; media load
  completion adds no fade; tool state changes (`running` → `completed`) do not flash.
- A finished run clears its reveal mark through `animationend` on the owning surface (the markdown
  root, the tool row, or the tool detail shell); re-render, layout change, completion and retry do
  not replay it. History and already-settled content carry no reveal attributes or animation.
- Under `prefers-reduced-motion: reduce`, both reveal and block-enter rules resolve to
  `animation: none` and the scheduler skips reveal markers; interrupted and completed turns
  finalize immediately; collapsed thinking/tool details mount on first expansion without animation.

## Visual baselines

`test/browser/visual-baselines.spec.mjs` compares `#webui-root` against the committed
`transcript-and-composer-{linux,darwin,win32}.png`. With no approved visual change, all three must
report no diff. If an intentional visual change is approved, regenerate all three platform images
together and review them as one change; updating only one platform is not accepted. The suite uses
the font files committed under `test/browser/fonts/`, so the comparison does not depend on installed
system fonts.

## Regression checks alongside the measurements

- **retry / edit / rewind:** `MessageActions` stays usable only while the turn is not live; retry
  resends, edit truncates and opens the rewind preview, and the preview overlay remains registered.
- **selection and copy:** selection spans reveal spans, inline content, process and answer; copy
  yields the complete text with no zero-width or split characters, and one-click copy matches the
  old behaviour.
- **scroll:** streaming follows the bottom; a user scroll up is not pulled back; recovery restores
  following; `TurnNavigator` jump highlight remains and jumping does not replay reveal.
- **interrupt / reconnect / complete:** interrupt finalizes with no animation; resume never
  duplicates the prefix; completion causes no DOM rebuild flash or animation replay.
- **collapsed content:** thinking and tool details stay unmounted while collapsed; first expansion
  mounts without a streaming animation.

## Browser suites to run

After the rebuild, run the browser suite and record its output; at minimum:

- `packages/webui/test/browser/streaming-performance.spec.mjs` — its current assertions report
  frame gaps and frame CPU, so pair that summary with the explicit latency and script measurements
  above instead of treating either alone as the whole budget.
- `packages/webui/test/browser/transcript.spec.mjs` — rendering, mermaid, media, streaming
  attributes and reduced-motion scenarios.
- `packages/webui/test/browser/visual-baselines.spec.mjs` — three-platform screenshots.
- `packages/webui/test/browser/transcript-scroll.spec.mjs`,
  `transcript-file-media.spec.mjs` and `turn-lifecycle.spec.mjs` — scroll, file-media and
  turn-lifecycle regressions.

Record for each run: branch commit, browser version, viewport, CPU throttling setting, the metric
summary or screenshot diff, and whether the transport was the deterministic fixture or the real
service.
