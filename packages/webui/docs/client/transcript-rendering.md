# Transcript rendering contracts

What the transcript renders and how the reply stream updates it. The single content renderer is
`client/features/markdown/ui/MarkdownDocument.public.tsx`; it renders static history and the live
reply stream through the same block components. `client/features/reply-stream/ui/ReplyStreamMarkdown.tsx`
adds the incremental window and reveal state. Each contract below names the test that pins it.

## Message content and settlement

`features/reply-stream/projection/reply-layout.ts` returns the final user/assistant/questionnaire groups and
activity placement for both stream and historical content. Ordered message parts are projected once
for each changed message. `WebuiReplyTranscript` renders those groups; history handoff and retries belong
to the application settlement owner described in [`ownership.md`](ownership.md).

**One model, one block renderer.** A reply turn is a `ReplyTurn` built from observed reply records.
Live and settled turns render the same `ReplyTurnRow` and `MarkdownDocument` block components; no
second history renderer exists. While a live surface is owned and active, `ReplyStreamMarkdown`
wraps `MarkdownDocument` to add reveal state; when the surface is not live or `ReplyAssistantBody` /
`ReplyProcessBlocks` has no live state, the same render site falls back to the static `MarkdownDocument`
branch for that turn (see [Static fallback](#static-fallback)). The turn row and record identity stay in
place across settlement; only an explicit replacement event — retry, edit, rewind or history overflow
— replaces the turn model. History pagination fills turns that are absent and never substitutes for a
settled turn already in the model. The answer content appears once in the answer region; the process
summary sits above it, and delivered file rows are not duplicated between the process and answer
regions.

**Reveal is presentation, not persistence.** The reply store commits every received character
immediately; the reveal animation only controls how new glyphs are drawn. Animation state never
decides turn completion, stream settlement, history synchronization or persistence. History
reconciliation runs from committed records independently of the turn phase; while history lags, the
observed content stays visible and refreshes in the background. See
[`ownership.md`](ownership.md) for the settlement and reconciliation rules.

Delivered files remain visible when a completed turn's process disclosure folds. An expanded process
shows them in its ordered activity; a collapsed process keeps the delivered content beside the final
answer. No duplicate file row is rendered. Content retention and media loading are separate: retaining
a file reference does not prove its bytes are available.

Pinned by `test/unit/transcript-fences.test.ts`, `test/unit/transcript-settled-turn.test.ts`,
`test/unit/transcript-shape.test.ts`, and `test/browser/transcript-file-media.spec.mjs`.

## Streaming reveal

- **Only appended glyphs reveal.** `ReplyStreamMarkdown` compares the new source with the previous
  commit and gives each grapheme of the appended suffix (segmented with `Intl.Segmenter`) an absolute
  start time. At most 256 live glyph ranges remain active per surface; earlier ranges settle
  immediately. Successive glyphs start at most 22 ms apart, and pending glyphs of a burst shorten
  their spacing so the batch's lead stays within 420 ms. A glyph that is already visible keeps its
  start time even when Markdown replaces its DOM node.
- **Highlight and motion.** Each revealed run renders inside a `data-webui-reply-run` span carrying
  `data-webui-reply-reveal` with its start time. `client/styles/markdown.css` runs
  `webui-markdown-reveal-glow` once per run: opacity rises from zero to full during the first 144 ms
  of the 480 ms animation, and a stationary blue-violet tint and shadow fade to the inherited text
  style by 480 ms without moving the glyph. The marker is removed from the animated element on
  `animationend`; a finished run never replays. This is a recorded distinct motion effect, not one of
  the four families in [`../design/design-language.md`](../design/design-language.md#motion).
- **Settlement and non-appends never replay.** History load, session return, disclosure
  open/close, completion, retry and layout changes display text without starting a reveal. A
  replacement or truncation drops pending ranges; interrupt/stop and completion finalize all text
  visibly with no lingering fade; a response whose first answer arrives together with `[DONE]`
  settles immediately. Reduced motion disables reveal scheduling and the CSS animation. A burst of
  50 frames coalesced into one commit (`REPLY_BURST_FRAME_LIMIT`) finalizes immediately and skips
  reveal while structural parsing continues.
- **Whole-block content enters once.** Math, Mermaid diagrams and delivered-asset cards use the
  whole-block fade (`webui-markdown-reveal-fade` / `.webui-markdown-block-enter`, with the surface
  motion duration) instead of per-glyph reveal. Text never fades at both parent and child levels.
  Tool labels and expanded tool input/result/error text use the same budgeted reveal
  (`ReplyRevealText`); output that already existed when a detail first opens is treated as settled,
  so only later growth reveals.

Pinned by `test/unit/reply-stream-live-render.test.tsx`,
`test/unit/markdown-incremental-window.test.ts`, and the reveal cases in
`test/browser/transcript.spec.mjs`.

## Incremental markdown window

- **Freeze only at block boundaries.** `features/markdown/projection/incremental-window.public.ts`
  keeps a `frozenPrefix` of complete top-level blocks and parses only the tail after it. A block is
  frozen only after it has closed (for example a closed fence, a completed list or quote, or a
  block ended by a later block); the window never freezes inside a block, list item or open fence.
  A later link reference definition unfreezes the affected frozen block for reparsing.
- **Bounded slicing with plain-text fallback.** `ReplyStreamMarkdown` updates the window with a 1 ms
  budget, raised to 2.5 ms for sources over 4096 characters or containing a code fence, and
  schedules at most eight animation-frame continuation slices for one source. A slice that hits its
  deadline renders the remainder as a plain-text block and keeps the parseable blocks; a later
  slice upgrades structure and syntax highlighting in place without changing the text. A tail over
  `DEFAULT_MARKDOWN_WINDOW_MAX_LENGTH` (16,384 characters) degrades to one plain-text block and
  recovers structurally when the block closes.
- **Stable identity and offsets.** Block keys derive from the block's absolute `offset`, and frozen
  blocks retain object and DOM identity across appends. Reveal ranges stay in absolute source
  offsets across frozen prefixes, plain-text fallbacks and upgrades, so an earlier range does not
  restart after a fallback recovers.
- **Streaming guard.** `features/markdown/projection/streaming-guard.ts` hides an unfinished
  `<deliver-assets>`, `<deliver_assets>`, `<image-gallery>` or `<media …>` tag prefix outside code
  fences until it can be classified, while an ambiguous prefix such as `<del` stays ordinary text.
- **Whole-fence highlighting.** A code fence is highlighted as one block and cached by fence body
  (bounded cache); multi-line tokens therefore keep their state. When a live fence's reveal runs
  finish, the block restores its highlighting and clears the reveal markers.

Pinned by `test/unit/markdown-incremental-window.test.ts`,
`test/unit/markdown-codeblock-c1-highlight.test.tsx`,
`test/unit/markdown-codeblock-c2-line-numbers.test.tsx`, `test/unit/markdown-mermaid.test.tsx`, and
the streaming cases in `test/browser/transcript.spec.mjs`.

## Reasoning and process activity

- **Reasoning is an activity row.** A thinking block uses the same activity row skeleton, icon,
  label spacing and 28 px row as terminal and file activity. It is open by default and can be
  folded independently — including while the turn is still streaming — without affecting the turn
  or the live activity indicator. The fold choice persists across new reasoning text.
- **Bounded, independently scrolling content.** The reasoning content is a keyboard-focusable
  region named by the row label (`思考过程`). It fits short content and caps at
  `min(220px, 32dvh)`, then scrolls internally with hidden scrollbars and contained overscroll.
  While live it follows appended text to the end only while the reader stays at the end; scrolling
  up pauses that card's follow, and returning to the end resumes it without releasing the
  transcript's own follower. The transcript and the reasoning card keep independent follow state.
- **Collapsed details and history.** A collapsed process disclosure keeps its detail unmounted on
  first render; the first expansion mounts it. Historical and settled content carries no reveal
  markers or entry animation, and a reopen does not replay old content.

Pinned by `test/unit/reply-stream-static-render.test.tsx`,
`test/unit/reply-stream-live-render.test.tsx`, `test/browser/turn-lifecycle.spec.mjs` and
`test/browser/transcript-scroll.spec.mjs`.

## Activity declaration registry

`features/reply-stream/projection/tool-blocks.ts` is the single declaration registry for activity
rows. `WEBUI_TOOL_DEFINITIONS` is built from `toolDef(aliases, icon, title, kind)` entries and one
alias map; duplicate normalized aliases fail at module load. The row `kind` distinguishes commands,
file reads/edits/deletes, searches, skills, plugins, PTC programs, web/browser/media, agents, tasks,
goals, interactions, memory, sessions, schedules, spaces, desktop actions, Mini Apps and generic
tools. Alias lookup normalizes by trimming, lowercasing and mapping whitespace/hyphens to `_`; wire
spellings in both snake_case and camelCase are read.

- **Resolution is total.** `resolveToolDefinition` handles thinking names, `memory` operation
  variants, `matrix_mcp` capability names, exact aliases, then family prefixes (`browser_`,
  `computer_`, `cron_`/`self_reminder`, `session_`, `space_`/`bunny_task_space`, `mcp:`/`__mcp__`/
  `mcp__`/`connector__`). A read of an image path switches the icon to `image`; an unknown name
  keeps a readable title and the generic `tool` kind/icon rather than being dropped.
- **One row model.** `projectToolActivity` returns the id, kind, tool name, visible title, type
  title, icon, normalized status (`pending`, `running`, `completed`, `error`, `cancelled`,
  `unknown`; numeric wire stages 1/2/3 map to running/completed/error and 4/5/other to
  pending/unknown), the sensitive flag and its resources. A non-empty argument `description` is the
  row name without changing the tool's own identity; a skill row names the skill; a PTC outer row
  uses its description or `运行代码`.
- **Sensitive tools stay redacted.** Secret/credential/API-key names (and `secret_`/`credential_`
  prefixes or such segments in any normalized name) hide the description, drop all resources and
  render redacted text in the detail rather than echoing arguments or results.
- **Group summary.** An activity group's icon is the single row category or `combine` when categories
  differ; its header joins the thinking count with `webuiActivitySummary`. The summary counts real
  tool call ids once, counts file paths uniquely and skips only hidden successful outer PTC
  `run_code` parents (no parent call id, no plugin provenance and no error); error or
  plugin-provenance outer rows remain visible and are counted. Categories are named through the
  shared phrase table. `ReplyToolIcon` maps the declared icon categories to the shared glyph set.

Pinned by `test/unit/reply-stream-projection.test.ts`, `test/unit/message-parts.test.ts`,
`test/unit/ptc-parts.test.ts`, and the tool-row, redaction and activity tests in
`test/browser/transcript.spec.mjs`.

**Typed system events and subagent lifecycle.** `projectReplyMessageParts` classifies a serialized
event envelope before ordinary text with one parse per message. An explicit `msgType: 3`, a system
role or the trusted `subagent-lifecycle` source makes `subagent.execution` and
`subagent.execution.recovery` internal: they render no bubble. The recovery marker is never
collected as a public fact. User/assistant messages without that marker, including a forged copy of
the complete event payload, stay ordinary JSON text. Legacy marker-less `runtime.warning` and
`todo_updated` envelopes keep their dedicated warning/omit projections, and other JSON remains
visible.

Public `subagent.execution` facts are indexed across the whole live or history message set before
task rows are projected (`applyReplySubagentExecutionStatus`), so a fact arriving before its task
row or after the task result still joins by stable identity. Matching uses the explicit
`tool_call_id` (wire `tool_call_id`/`toolCallId`) or the child session id carried by the task
result — structured `sub_session_id`/`session_id` fields or legacy result text such as
`content[0].text` containing `<task_error task_id="…" session_id="…">` — never message position or
agent name. Facts collapse per child/turn with terminal status winning over `started`; multiple
children keep separate statuses. `started` merges as running, `completed` as completed, `failed` as
error, and `aborted`/`interrupted` as cancelled. The task's description-based title is preserved,
and its child session resource stays navigable from the same result/fact identity. Pinned by
`test/unit/reply-stream-projection.test.ts` and the real-history task test in
`test/browser/transcript.spec.mjs`.

## Tool resources and real navigation

`ActivityResource` is the declared resource union: `file`, `directory`, `diff`, `url`, `session`,
`skill`, `plugin`, `plan`, `task`, `goal`, `schedule`, `space`, `miniapp`, `terminal`, `memory`,
`browser` and `authorization`. `extractToolResources` in `projection/tool-blocks.ts` derives them
from tool arguments and parsed result records: a result object or a JSON string up to 64,000
characters is inspected through known nested keys to depth 3, at most 32 records; resources are
deduplicated by kind and identity, URLs must be `http`/`https` (no schema-relative or other scheme),
file paths reject scheme URLs, and sensitive tools return none. Tool-family rules are explicit:
`read` yields a file with line range, `ls` a directory, edit tools a diff, search/grep/find file
paths with lines, URL tools safe web URLs, `space_*` entities only space ids (never local file
paths), and a command tool only an explicit `terminal_id`/`pty_id` field (never a string taken from
the command). A single resource is a sibling button in the row header; multiple resources appear in
the opened detail list; a resource the shell cannot resolve is rendered as plain text, not a dead
button, and unsafe raw data stays readable.

`resolveActivityResource` in `src/client/shell/WebuiClientFoundationApp.tsx` binds each offered
action to the current session and the real owner navigation:

- The context `sessionId` must match the selected session; every returned action re-checks the
  current selection before dispatching, so a stale closure after a session switch is a no-op.
  Workspace paths go through `resolveWebuiWorkspaceActivityPath`, which requires the selected
  workspace root, validates positive line ranges (end ≥ start, end only with start), parses the
  reference and requires the resolved path to stay inside the workspace.
- `file` opens the workspace file preview with the line selection/scroll target; `directory` opens
  the files view with its selected path; `diff` opens the workspace review with its selected path.
- `url` calls `openActivityExternalUrl`: only safe `http(s)` URLs (no embedded credentials) are
  handed to a pop-up window, `opener` is cleared and the WebUI page's own location is not changed.
  A blocked pop-up shows the failure toast and leaves the action retryable.
- `session` requires a known session and switches the shell to it; `skill` and `plugin` open the
  plugin-management owner's skills/plugins area with a navigation request (the owner then reads the
  skill/plugin detail); `schedule` and `space` open their existing pages focused on the id;
  `miniapp` checks that the workflow is available and the catalogue row is enabled (loading the
  listing when needed) and opens the standalone app window; `browser` requires exactly one open web
  tab matching the target/browser id and selects it; `terminal` finds the terminal and its open
  workspace tab, refreshing the terminal list once when absent.
- `plan`, `task`, `goal`, `memory` and `authorization` resources have no shell resolution yet and
  stay visible as plain text rather than inventing an owner destination.

Pinned by `test/browser/transcript.spec.mjs` (workspace targets, session/owner resources, unsafe
data and retry, plugin/schedule/space, Mini App/browser) and
`test/unit/reply-stream-projection.test.ts`.

## Static fallback

The static path is a branch of the same renderer, not a second document model:

- `ReplyAssistantBody` and `ReplyProcessBlocks` render `ReplyStreamMarkdown` / `ReplyRevealText`
  only while the live surface is active and owned; otherwise the same turn renders the static
  `MarkdownDocument` branch. Settled/history content therefore has no reveal markers, no entry
  animation and no replay, while keeping the same `ReplyTurn` and block model. Collapsed process and
  tool detail is unmounted on first render and mounts on first open; historical reasoning opens in a
  keyboard-accessible card.
- Markdown parsing preserves content on every fallback: a lexer throw renders the raw source as
  plain text blocks; an unrecognized marked token becomes a `fallback` block rendered as a paragraph;
  a slice budget exhaustion or over-window tail becomes a `plain-text` block that preserves line
  breaks and reveal runs and upgrades on a later slice.
- Mermaid render failures (invalid or half-streamed fences) fall back to a plain code block with no
  SVG and do not break the transcript; a theme change repaints the diagram rather than leaving the
  fallback.
- For process details, when the runtime diff facade is unavailable, edit tool rows are summarized by
  a fallback diff card derived from the edit tools' arguments/results (`webuiEditFileStat`: file
  name and added/deleted counts, first three shown with the rest behind the disclosure); other tool
  rows remain. With the authoritative façade present, edit rendering follows it and
  `isWebuiEditTool` excludes `delete_file`; structured error/result details fall back to the raw or
  JSON text representation and redact sensitive payloads.

Pinned by `test/unit/reply-stream-static-render.test.tsx`, `test/unit/markdown-rules.test.tsx`,
`test/unit/markdown-incremental-window.test.ts` and `test/browser/transcript.spec.mjs` (invalid and
half-streamed diagrams, activity settlement and redaction).

## Stable identities

- **Turn and row.** A turn's `id` and `messageId` are the owning transcript group's first message
  id; `messageIds` lists the distinct source ids folded into the turn; answer blocks are
  `${messageId}-answer-${index}`; process segments retain their source `messageId`. An unchanged
  settled group returns the same immutable `ReplyTurn` object across rebuilds, and transcript rows
  use `turn.id` as their key so a turn keeps its row identity while another streams.
- **Parts and calls.** `partId` is preserved from the wire when present and otherwise derives
  deterministically from the message and part index; questionnaire/delegation suffixes are
  deterministic. A tool call's identity is its real call id (`toolCallId`, `id` or `tool_call_id`,
  trimmed) in either spelling; `fallbackId` is used only when no real id exists. PTC chunk merges
  key by call id (later field values win, the call keeps its first position), parent/child matching
  uses call ids rather than part ids, and `partId` survives PTC flattening and process projection.
- **Activity keys.** Tool activities use the real call id or the supplied fallback id; thinking
  identities default from `messageId`/part identity; activity groups, tool runs and thinking rows
  derive keys from the group message id, ordinal and identity. Expansion state and reveal surfaces
  (`shownSurfaces`) are keyed by these identities so a reopened or returned-to turn keeps its state
  without replaying animation.
- **Markdown keys.** `markdownBlockKey` is `type@offset` with the absolute source offset, falling
  back to `type-index` only when no offset is known; nested list items key by their first block
  offset. Offsets stay stable across growth, frozen prefixes and plain-text fallback/recovery, and
  an animation-end marker is cleared only from the element that animated.

Pinned by `test/unit/reply-stream-projection.test.ts`, `test/unit/message-parts.test.ts`,
`test/unit/ptc-parts.test.ts`, `test/unit/markdown-incremental-window.test.ts`,
`test/unit/markdown-rules.test.tsx`, `test/unit/reply-stream-static-render.test.tsx` and the live
stream ordering tests in `test/browser/transcript.spec.mjs`.

## Workspace media

Workspace file references and delivered-file rows share the same inline media reader. Images
(including SVG and PNG), supported video and audio files render their contents in the transcript;
video and audio use native controls without autoplay. Markdown image syntax and recognized bare
media filenames in inline code use the same workspace resource path. Non-media files keep links.
Remote HTTP(S) media are not automatically previewed. Explicit absolute local paths also work
outside the session workspace: the file tab and authenticated media URL use the named file's
containing directory as their read root. Relative traversal paths remain invalid.

Delivered-file rows keep their icon and display name together, including when a reference cannot
be opened. The icon type comes from the source filename, independently of a human-readable caption.

The host serves actual workspace bytes with byte-range support. A transient media load failure
retries a bounded number of times; content synchronization and media-byte availability remain
independent. A tree root can supply the selected workspace even if the current flat page omits it,
and a newly created external session triggers an authoritative catalogue reload.

Pinned by `test/unit/transcript-file-anchor-anchors.test.tsx`, `test/unit/webui-session-catalog.test.ts`,
`test/browser/transcript-file-media.spec.mjs` and the production-runtime client scenarios in
`test/integration/agent-transcript.test.ts`.

## Code fences

| Rule | Detail |
| --- | --- |
| Highlighting | A fence whose language is registered with the local `highlight.js/lib/core` is rendered with hljs markup (the `hljs-*` class on `<code>`). A fence whose language is unknown, absent or empty takes the plain `<pre><code>` path. |
| No extra dependency | The renderer reuses the `highlight.js/lib/core` registration and the per-language imports the file already declares; the full `highlight.js` bundle is never imported. |
| Illegal syntax is tolerated | `ignoreIllegals: true`, so a fence tagged `ts` containing prose does not throw and does not drop characters. |
| Text is preserved | Highlighting wraps the text and never changes it: stripping the markup recovers the fence body exactly. |
| Fence labels | A fence title (```` ```ts title="a.ts" ````) renders as a label; `marked` keeps the text after the backticks, so the label is parsed rather than re-lexed. |

Pinned by `test/unit/markdown-codeblock-c1-highlight.test.tsx`, `test/unit/transcript-fences.test.ts`.

## Line-number gutter

- A fence with **two or more** lines renders a gutter numbered `1..N`, one entry per line, in document
  order.
- A fence whose body is empty or whitespace-only renders no gutter, and neither does a single-line
  fence — including a one-line body that ends without a newline.
- The gutter is a sibling of the `<pre>`, not inside it, so copying the code block does not copy the
  numbers, and it does not scroll horizontally with the code.
- The gutter is independent of highlighting: plain-path fences get one too.

Pinned by `test/unit/markdown-codeblock-c2-line-numbers.test.tsx`.

## File and line references

- File references are recognized in explicit Markdown links and inline-code spans; ordinary prose is
  not scanned for path-shaped substrings.
- An inline-code span renders as a file reference when it contains a path with a filename extension,
  or a bare filename with a supported extension. A bare code identifier such as
  `UserTypeEnum` or `schema.table_name` remains code.
- A reference of the form `` `path/to/file.ts:120` `` renders as a clickable anchor carrying the
  line number, not as literal text.
- Clicking it invokes `onOpenFile` with the parsed reference.
- Absolute local references outside the workspace retain their absolute identity until the file
  tab or media URL splits them into directory and filename. Existing workspace-relative references
  keep their original meaning.
- If a relative path with directories is absent, the runtime adapter may complete a unique,
  segment-aligned suffix from workspace search. Ambiguous or truncated search results do not pick
  a file. Bare-filename references retain their existing workspace search behavior.
- A bare `` `file.ts` `` with no line number is still a valid reference.
- A string that merely contains a colon is not turned into a reference.

The parser is `parseMarkdownFileReference` in `features/markdown/contracts/file-reference.ts`; the
anchors are produced by `fileReferenceAnchor` in `features/markdown/ui/MarkdownInlineView.tsx`. Pinned by `test/unit/transcript-file-anchor-anchors.test.tsx`,
`test/unit/markdown-autolink-double-anchor.test.tsx`.

## Math

`$…$` and `$$…$$` are tokenized by `marked` and rendered with `katex.renderToString`. The renderer
never scans the DOM for math, and `katex/contrib/auto-render` must not be introduced. The KaTeX
stylesheet and fonts arrive through the single compiled stylesheet — see
[`../design/design-language.md`](../design/design-language.md).

## Out of scope here

Tables, turn navigation, tool cards, retry affordances and message shapes have their own suites
(`transcript-shape.test.ts`, `transcript-retry-*.test.tsx`,
`webui-transcript-widgets-integration.test.ts`). Stream/frame semantics — including what a stop does
to already-received frames — are the conversation substrate's contract; see
[`ownership.md`](ownership.md).

## Performance and verification

The turn control plane lives in `features/turn/contracts/turn-stream.ts` (`TurnStreamState`):
subscription ownership, generation fencing, phase, cursor, recovery, runtime events and workspace
progress; it holds no reply body. The reply slice (`features/reply-stream/contracts/reply-stream.ts`)
holds the observed reply records and the injection points for scheduling, microtasks and clock. The
application injects frame scheduling and time, so projections and application owners do not touch
`requestAnimationFrame` or `performance.now` directly.

The built-client browser gate enforces the repository's absolute 50 ms application budget, main-thread
CPU p95 per frame under 50 ms, and records frame-pacing diagnostics; the measurement procedure and
what it does not prove are in [`../verification/browser-suite.md`](../verification/browser-suite.md).
The stricter live-service comparison checklist — reveal rhythm, long tasks, burst coalescing, visual
baselines and regression cases — is in
[`../verification/reply-stream-real-service-checks.md`](../verification/reply-stream-real-service-checks.md).

| Contract | Targeted tests |
| --- | --- |
| Frame reduction, microtask burst coalescing, 50-frame settlement, reply layout | `test/unit/reply-stream-live.test.ts`, `test/unit/reply-stream-projection.test.ts` |
| Reveal timing and live rendering | `test/unit/reply-stream-live-render.test.tsx`, `test/browser/transcript.spec.mjs` |
| Incremental window, fallback and fence highlighting | `test/unit/markdown-incremental-window.test.ts` |
| Activity registry, sensitive redaction and summaries | `test/unit/reply-stream-projection.test.ts`, `test/browser/transcript.spec.mjs` |
| Resource resolution and real owner navigation | `test/browser/transcript.spec.mjs`, `test/unit/reply-stream-projection.test.ts` |
| Static fallback, single mount and no history animation | `test/unit/reply-stream-static-render.test.tsx`, `test/unit/markdown-rules.test.tsx`, `test/browser/transcript.spec.mjs` |
| Stable turn, part and block identities | `test/unit/reply-stream-projection.test.ts`, `test/unit/message-parts.test.ts`, `test/unit/ptc-parts.test.ts`, `test/unit/markdown-incremental-window.test.ts` |
| Reasoning layout, fold and independent scroll | `test/browser/turn-lifecycle.spec.mjs`, `test/browser/transcript-scroll.spec.mjs` |
| Settlement, observation and history reconciliation | `test/unit/transcript-settled-turn.test.ts`, `test/unit/reply-stream-settlement.test.ts`, `test/browser/turn-lifecycle.spec.mjs` |
| Streaming responsiveness in the built client | `test/browser/streaming-performance.spec.mjs` |

These tests prove the named client behavior and seams. Fixture-backed browser cases use the
deterministic in-page transport; a claim about the live service needs the running-service checks
above. The visual baselines are regression baselines of this client, not evidence against a user's
reference capture.
