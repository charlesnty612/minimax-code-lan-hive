// Published settlement surface of the reply stream: the owner the composition
// root drives and the frame port the Turn delivery sink writes into.

import type { WebuiSessionStore } from "../../../application/session-store.js";
import type { WebuiTranscriptHistoryOwner } from "../../../conversation/transcript-history.js";
import type { ReplyFrameScheduler, ReplyStreamFramePort, ReplyStreamState } from "../contracts/reply-stream.js";
import {
  createReplySettlementOwner as createReplySettlementOwnerImpl,
  createReplyStreamFramePort as createReplyStreamFramePortImpl,
} from "./reply-settlement.js";

export interface WebuiReplySettlementOwner {
  readonly start: () => void;
  readonly retry: (sessionId: string) => void;
  readonly invalidate: (
    sessionId: string,
    options?: { readonly preserveCurrentStream?: boolean },
  ) => void;
  readonly releaseSession: (sessionId: string) => void;
  readonly dispose: () => void;
}

export function createWebuiReplySettlementOwner(deps: {
  readonly store: WebuiSessionStore;
  readonly history: WebuiTranscriptHistoryOwner;
  readonly setTimer?: (callback: () => void, delayMs: number) => () => void;
  readonly now?: () => number;
  readonly frameBudgetMs?: number;
}): WebuiReplySettlementOwner {
  return createReplySettlementOwnerImpl(deps);
}

export function createReplyStreamFramePort(
  setReply: (update: (current: ReplyStreamState) => ReplyStreamState) => void,
  scheduler: ReplyFrameScheduler | undefined,
  isCurrent: () => boolean,
): ReplyStreamFramePort {
  return createReplyStreamFramePortImpl(setReply, scheduler, isCurrent);
}
