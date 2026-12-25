// Projection-local items produced from one wire message before grouping into
// reply turns. Kept here so message parsing and grouping share one shape.

import type { WebuiMessageAttachment } from "../../transcript/contracts/message-view.js";
import type { WebuiTurnDiffView } from "../../../../shared/contracts/session.js";
import type {
  ReplyMessageActionCapabilities,
  ReplyQuestionnaireResponseAnswer,
  ReplyQuestionnaireResponseSummary,
  ReplyRuntimeWarningView,
} from "../contracts/reply-view.js";
import type { ReplyDeliveredAsset } from "../contracts/reply-model.js";

export type { ReplyDeliveredAsset } from "../contracts/reply-model.js";
export type {
  ReplyMessageActionCapabilities,
  ReplyQuestionnaireResponseAnswer,
  ReplyQuestionnaireResponseSummary,
  ReplyRuntimeWarningView,
} from "../contracts/reply-view.js";

export interface ReplyMessageForParts {
  readonly msgId: string;
  readonly turnId?: string;
  readonly queryKey?: string;
  readonly role?: string;
  readonly msgType?: number;
  readonly source?: string;
  readonly msgContent?: string;
  readonly thinkingContent?: string;
  readonly thinkingDurationMs?: number;
  readonly toolCalls?: readonly Record<string, unknown>[];
  readonly attachments?: readonly unknown[];
  readonly parts?: readonly Record<string, unknown>[];
  readonly communicationInfosJson?: unknown;
  readonly usage?: Record<string, unknown>;
}

export type ReplyMessagePart =
  | { readonly id: string; readonly partId?: string; readonly type: "thinking"; readonly content: string; readonly kind?: string; readonly durationMs?: number }
  | { readonly id: string; readonly partId?: string; readonly type: "cognitive"; readonly content: string; readonly kind?: string }
  | { readonly id: string; readonly partId?: string; readonly type: "compaction"; readonly content: string; readonly kind?: string }
  | { readonly id: string; readonly partId?: string; readonly type: "text"; readonly content: string }
  | { readonly id: string; readonly partId?: string; readonly type: "tool_call"; readonly toolCall: Record<string, unknown> }
  | { readonly id: string; readonly partId?: string; readonly type: "agent_joined"; readonly agent: Record<string, unknown> }
  | { readonly id: string; readonly partId?: string; readonly type: "delegation"; readonly message: Record<string, unknown> }
  | { readonly id: string; readonly partId?: string; readonly type: "questionnaire_response"; readonly summary: ReplyQuestionnaireResponseSummary }
  | { readonly id: string; readonly partId?: string; readonly type: "asset_list"; readonly assets: readonly ReplyDeliveredAsset[] }
  | { readonly id: string; readonly partId?: string; readonly type: "runtime_warning"; readonly warning: ReplyRuntimeWarningView };

type ReplyItemCommon = {
  readonly messageId: string;
  readonly partId?: string;
  readonly turnId?: string;
  readonly sourceMessageId?: string;
  readonly timestamp?: number;
  readonly usage?: Record<string, unknown>;
};

type ReplyTextFields = {
  readonly text: string;
  readonly diff?: WebuiTurnDiffView;
  readonly actions?: ReplyMessageActionCapabilities;
  readonly isGoal?: boolean;
  readonly attachments?: readonly WebuiMessageAttachment[];
};

export type ReplyTranscriptItem =
  | (ReplyItemCommon & ReplyTextFields & { readonly kind: "user" })
  | (ReplyItemCommon & ReplyTextFields & { readonly kind: "assistant" })
  | (ReplyItemCommon & ReplyTextFields & {
      readonly kind: "thinking";
      readonly durationMs?: number;
    })
  | (ReplyItemCommon & {
      readonly kind: "tool";
      readonly tools: readonly Record<string, unknown>[];
      readonly diff?: WebuiTurnDiffView;
      readonly actions?: ReplyMessageActionCapabilities;
      readonly isGoal?: boolean;
    })
  | (ReplyItemCommon & {
      readonly kind: "questionnaire_response";
      readonly summary: ReplyQuestionnaireResponseSummary;
    })
  | (ReplyItemCommon & {
      readonly kind: "activity";
      readonly activityType: "cognitive" | "compaction" | "delegation" | "agent_joined" | "asset_list" | "runtime_warning";
      readonly text?: string;
      readonly detail?: Record<string, unknown>;
      readonly warning?: ReplyRuntimeWarningView;
    });

export type ReplyActivityPart =
  | { readonly partId?: string; readonly type: "thinking"; readonly text: string; readonly durationMs?: number }
  | { readonly partId?: string; readonly type: "text"; readonly text: string }
  | { readonly partId?: string; readonly type: "cognitive"; readonly text: string }
  | { readonly partId?: string; readonly type: "compaction"; readonly text: string }
  | { readonly partId?: string; readonly type: "tool"; readonly tool: Record<string, unknown> }
  | { readonly partId?: string; readonly type: "delegation"; readonly message: Record<string, unknown> }
  | { readonly partId?: string; readonly type: "agent_joined"; readonly agent: Record<string, unknown> }
  | { readonly partId?: string; readonly type: "asset_list"; readonly assets: readonly Record<string, unknown>[] }
  | { readonly partId?: string; readonly type: "runtime_warning"; readonly title: string; readonly meta?: string; readonly text: string };
