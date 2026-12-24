// Retired host implementation, declared once and enforced by two different checks.
//
// The two checks have different domains and must not be collapsed into one list:
// `check:source` inspects the files that exist in this repository, while
// `check:standalone` inspects the input graph of the produced bundle. A path
// therefore belongs to exactly one of the two sets below.

// Must not exist as public source at all. Enforced by `check:source`.
export const retiredSourceRoots = [
  "packages/agent-modules/team/",
  "packages/agent-modules/permission/src/confirmation-gateway-client.ts",
  "packages/tui/src/auth/identity.ts",
  "packages/local-runtime/src/messages/queue-serialization.ts",
  "packages/local-runtime/src/workspace-indexing/",
  "packages/local-runtime-v2/src/service/workspace/indexing.ts",
  "packages/local-runtime-v2/src/application/conversation/workspace-snapshot-gate.ts",
  "packages/agent-tools/src/desktop/local-workspace-semantic-search.ts",
  "packages/thrift-gen/",
  "packages/thrift-gen-client/",
  "packages/local-runtime/src/http/",
  "packages/local-runtime-v2/src/http/",
  "packages/protocol/src/generated/",
  "packages/local-runtime-v2/src/service/session-handoff/",
  // The model picker's cascade. It was two popups — a list and a fly-out —
  // with a dismissal listener each, and the fly-out's listener claimed the
  // pointerdown that was meant for a model row, so the row was retracted
  // before the click landed. The picker is one popup with two states now, and
  // the pieces below are not coming back: a second popup is what made the
  // picker feel broken.
  "packages/webui/src/client/features/models/ui/ModelSettingsFlyout.tsx",
  "packages/webui/src/client/features/models/ui/ModelDraftEditor.tsx",
  "packages/webui/src/client/features/models/ui/ModelMenu.tsx",
  "packages/webui/src/client/features/models/projection/model-picker-cascade.ts",
  "packages/webui/src/client/features/models/projection/model-picker-hover.ts",
  "packages/webui/src/client/features/models/projection/model-favorites.ts",
  "packages/webui/src/client/features/models/projection/model-picker-search.ts",
  "packages/webui/src/client/features/models/bindings/use-model-picker-interaction.ts",
  // The composer's brain. The thinking level moved into the picker, where the
  // model it belongs to is on screen: a second control for the same state is
  // a second thing to disagree with the first.
  "packages/webui/src/client/features/composer/ui/ThinkingTrigger.tsx",
  "packages/local-runtime-v2/src/service/prompt-config/desktop-key.ts",
  "packages/local-runtime-v2/src/service/prompt-config/initialize.ts",
  "packages/local-runtime-v2/src/service/prompt-config/prompt-config-cloud-client.ts",
  "packages/local-runtime-v2/src/service/prompt-config/prompt-config.service.ts",
  "packages/local-runtime-v2/src/service/prompt-config/runtime/runtime-auth.ts",
  "packages/local-runtime-v2/src/service/prompt-config/storage/encrypted-prompt-storage.ts",
  "packages/local-runtime-v2/src/service/prompt-config/storage/prompt-crypto.ts",
  "packages/local-runtime-v2/src/service/prompt-config/storage/read-context.ts",
  "packages/tui/src/update/service.ts",
  // The reply stream was rebuilt around features/markdown, features/reply-stream
  // and the turn-stream contracts. The old transcript/turn pipeline below is a
  // retired host implementation, not a fallback: check:source rejects a file at
  // any of these paths, and check:standalone keeps them out of the bundle. The
  // guard in scripts/check-webui-retired.mjs additionally rejects imports and
  // unique export names from the same implementation.
  "packages/webui/src/client/features/transcript/ui/markdown.public.tsx",
  "packages/webui/src/client/features/transcript/ui/SessionTranscript.tsx",
  "packages/webui/src/client/features/transcript/ui/MessageItem.tsx",
  "packages/webui/src/client/features/transcript/ui/AssistantBody.tsx",
  "packages/webui/src/client/features/transcript/ui/TranscriptPrimitives.tsx",
  "packages/webui/src/client/features/transcript/ui/ActivityIndicator.tsx",
  "packages/webui/src/client/features/transcript/projection/transcript-view-model.ts",
  "packages/webui/src/client/features/transcript/projection/transcript-projection.ts",
  "packages/webui/src/client/features/transcript/projection/message-projection.ts",
  "packages/webui/src/client/features/transcript/projection/message-parts.ts",
  "packages/webui/src/client/features/transcript/projection/ptc-parts.ts",
  "packages/webui/src/client/features/transcript/projection/tool-projection.ts",
  "packages/webui/src/client/features/transcript/projection/settled-turn.ts",
  "packages/webui/src/client/features/transcript/projection/transcript-shape.ts",
  "packages/webui/src/client/features/transcript/contracts/transcript-view.ts",
  "packages/webui/src/client/features/transcript/application/transcript-settlement.ts",
  "packages/webui/src/client/features/turn/projection/stream-state.ts",
  "packages/webui/src/client/features/turn/projection/stream-recovery.ts",
  "packages/webui/src/client/features/turn/contracts/stream-state.ts",
  "packages/webui/src/client/features/turn/application/stream-loop-sink.ts",
  "packages/webui/src/client/features/turn/application/stream-state-bundle.ts",
  "packages/webui/src/client/features/transcript/ui/webui-mermaid.tsx",
  "packages/webui/src/client/features/transcript/projection/message-file-reference.ts",
  "packages/webui/src/client/features/transcript/ui/Transcript.tsx",
  "packages/webui/src/client/conversation/stream-instrumentation.ts",
  "packages/webui/src/client/features/turn/contracts/stream-loop.ts",
];

// May exist as public source, but must never be reachable from the standalone
// build. Enforced by `check:standalone`.
export const nonBundledSources = [
  "packages/local-runtime/src/services/cu/native.ts",
];

// Anything retired from the source tree must also stay out of the build graph, so
// the boundary check enforces both sets. Declaring the union here keeps a path
// that later becomes publishable from silently losing its bundle restriction.
export const retiredBuildInputs = [
  ...retiredSourceRoots,
  ...nonBundledSources,
];
