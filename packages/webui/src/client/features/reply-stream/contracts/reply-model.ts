// The immutable static reply model: one settled turn as the renderer sees it.
// Built by the pure reply projection; components only read it.

import type { WebuiTurnDiffView } from "../../../../shared/contracts/session.js";
import type { WebuiMessageAttachment, WebuiQueueSend } from "../../transcript/contracts/message-view.js";
import type {
  ReplyMessageActionCapabilities,
  ReplyQuestionnaireResponseSummary,
  ReplyRuntimeWarningView,
} from "./reply-view.js";

export interface ReplyDeliveredAsset {
  readonly src: string;
  readonly name: string;
  readonly mediaType?: string;
  readonly caption?: string;
  readonly deleted?: boolean;
}

/** One ordered activity entry inside an assistant turn. */
export type ReplyProcessPart =
  | { readonly type: "thinking"; readonly text: string; readonly durationMs?: number }
  | { readonly type: "text"; readonly text: string }
  | { readonly type: "cognitive"; readonly text: string }
  | { readonly type: "compaction"; readonly text: string }
  | { readonly type: "tool"; readonly tool: Record<string, unknown> }
  | { readonly type: "delegation"; readonly message: Record<string, unknown> }
  | { readonly type: "agent_joined"; readonly agent: Record<string, unknown> }
  | { readonly type: "asset_list"; readonly assets: readonly ReplyDeliveredAsset[] }
  | { readonly type: "runtime_warning"; readonly title: string; readonly meta?: string; readonly text: string };

export interface ReplyProcessSegment {
  readonly messageId: string;
  readonly thinking?: string;
  readonly thinkingDurationMs?: number;
  readonly tools?: readonly Record<string, unknown>[];
  readonly parts?: readonly ReplyProcessPart[];
}

export interface ReplyAnswerBlock {
  readonly kind: "answer";
  readonly id: string;
  readonly text: string;
}

export type ReplyBlock = ReplyAnswerBlock | { readonly kind: "process"; readonly parts: readonly ReplyProcessPart[] };

export interface ReplyQuestionnaireRecord {
  readonly messageId: string;
  readonly summary: ReplyQuestionnaireResponseSummary;
  readonly timestamp?: number;
}

export interface ReplyTurnBase {
  /** Stable row key: the owning transcript group's first message id. */
  readonly id: string;
  readonly messageId: string;
  /** Real wire source identity for a queued intent and its canonical message. */
  readonly sourceMessageId?: string;
  readonly sessionId?: string;
  readonly turnId?: string;
  readonly timestamp?: number;
  /** Every source message id folded into this row, for host anchoring (plan card). */
  readonly messageIds: readonly string[];
  readonly questionnaire?: ReplyQuestionnaireRecord;
}

export interface ReplyUserTurn extends ReplyTurnBase {
  readonly role: "user";
  readonly userText: string;
  readonly isGoal?: boolean;
  readonly actions?: ReplyMessageActionCapabilities;
  /** Pending queue-send status for a not-yet-accepted local queued line. */
  readonly queueSend?: WebuiQueueSend;
}

export interface ReplyAssistantTurn extends ReplyTurnBase {
  readonly role: "assistant";
  readonly thinking?: string;
  readonly thinkingDurationMs?: number;
  readonly tools?: readonly Record<string, unknown>[];
  readonly answers: readonly ReplyAnswerBlock[];
  readonly processSegments: readonly ReplyProcessSegment[];
  readonly totalRequestDurationMs?: number;
  readonly totalOutputTokens?: number;
  readonly wallClockDurationMs?: number;
  readonly processForceExpanded?: boolean;
  readonly initialDiff?: WebuiTurnDiffView;
  readonly attachments?: readonly WebuiMessageAttachment[];
  readonly actions?: ReplyMessageActionCapabilities;
}

export interface ReplyQuestionnaireTurn extends ReplyTurnBase {
  readonly role: "questionnaire";
  readonly questionnaire: ReplyQuestionnaireRecord;
}

export type ReplyTurn = ReplyUserTurn | ReplyAssistantTurn | ReplyQuestionnaireTurn;
