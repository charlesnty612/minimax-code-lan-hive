// Pure history/context transforms the turn attach path needs: which messages a
// user sees when joining a turn in progress, the elapsed anchor, and the context
// usage snapshot. Uses the transcript contract seam, not a private projection.

import type { WebuiClientMessage } from "../../transcript/contracts/message-view.js";
import { projectWebuiMessageToObservedReply } from "../../transcript/contracts/message-stream.js";
import { latestContextUsage, readContextUsageSnapshot } from "../../composer/contracts/context-usage.js";
import type { ReplyObservedRecord } from "../../reply-stream/contracts/reply-stream.js";

interface HistoryPage {
  readonly messages?: readonly WebuiClientMessage[];
  readonly contextSnapshot?: Record<string, unknown>;
}

export interface TurnHistorySeed {
  readonly records: readonly ReplyObservedRecord[];
  readonly startedAtMs?: number;
  readonly contextUsage?: Record<string, unknown>;
}

/** The latest user turn and everything after it: the only slice an attach seeds. */
export function anchorTurnHistory(page: unknown): TurnHistorySeed {
  const history = (page as HistoryPage | undefined)?.messages ?? [];
  let latestUserIndex = -1;
  for (let index = history.length - 1; index >= 0; index -= 1) {
    const message = history[index];
    if (message?.role === "user" || message.msgId.startsWith("msg-user-")) {
      latestUserIndex = index;
      break;
    }
  }
  const latestTurn = history.slice(
    latestUserIndex >= 0 ? latestUserIndex : Math.max(0, history.length - 1),
  );
  const records = latestTurn.map(projectWebuiMessageToObservedReply);
  const startedAt = latestTurn.find((message) => message.role === "user")?.timestamp;
  const snapshot = (page as HistoryPage | undefined)?.contextSnapshot;
  const contextUsage = snapshot
    ? readContextUsageSnapshot(snapshot)
    : latestContextUsage(records);
  return {
    records,
    ...(typeof startedAt === "number" ? { startedAtMs: startedAt } : {}),
    ...(contextUsage ? { contextUsage } : {}),
  };
}

/** Every message of a replacement page, projected for the reply slice. */
export function replaceTurnHistory(page: unknown): readonly ReplyObservedRecord[] {
  return ((page as HistoryPage | undefined)?.messages ?? []).map(
    projectWebuiMessageToObservedReply,
  );
}
