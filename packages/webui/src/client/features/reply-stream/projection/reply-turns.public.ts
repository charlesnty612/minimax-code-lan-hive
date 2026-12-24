// Published derivation of static reply turns for the transcript container.
// Owned by reply-stream; the old transcript container consumes it until S3
// moves the container here and S4 deletes the old projection.

import type { WebuiClientMessage, WebuiQueryCollapseView } from "../../transcript/contracts/message-view.js";
import type { ReplyTurn } from "../contracts/reply-model.js";
import { buildReplyTurns as buildReplyTurnsImpl } from "./reply-blocks.js";

export interface ReplyTurnsInput {
  readonly messages: readonly WebuiClientMessage[];
  readonly queryCollapseViews?: readonly WebuiQueryCollapseView[];
  readonly sessionId?: string;
  /** While a turn is live, historical user actions that mutate are withheld. */
  readonly mutationsBlocked?: boolean;
}

/** Build the immutable static reply turns for one ordered message list. */
export function buildReplyTurns(input: ReplyTurnsInput): readonly ReplyTurn[] {
  return buildReplyTurnsImpl(input);
}
