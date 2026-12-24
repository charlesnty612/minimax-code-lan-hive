// Content synchronization belongs to the application, independently of mounted
// views: reconcile observed reply records with durable history pages and keep
// the retained set until persistence covers them.

import type { WebuiSessionStore } from "../../../application/session-store.js";
import type { WebuiTranscriptHistoryOwner } from "../../../conversation/transcript-history.js";
import { isTurnStreamLive } from "../../turn/contracts/turn-stream.js";
import type { WebuiClientMessagePage } from "../../transcript/contracts/message-view.js";
import {
  REPLY_BURST_FRAME_LIMIT,
  type ReplyFrameScheduler,
  type ReplyObservedRecord,
  type ReplyStreamCommit,
  type ReplyStreamState,
} from "../contracts/reply-stream.js";
import { isReplyObservedPersisted } from "../projection/settled-reply.js";
import { reduceReplyStreamFrame } from "../projection/streaming-reply.js";

export interface ReplySettlementOwner {
  readonly start: () => void;
  readonly retry: (sessionId: string) => void;
  readonly invalidate: (
    sessionId: string,
    options?: { readonly preserveCurrentStream?: boolean },
  ) => void;
  readonly releaseSession: (sessionId: string) => void;
  readonly dispose: () => void;
}

interface SettlementAttempt {
  stream?: unknown;
  page?: WebuiClientMessagePage;
  reads: number;
  inFlight: boolean;
  cancel?: () => void;
}

export function createReplySettlementOwner(deps: {
  readonly store: WebuiSessionStore;
  readonly history: WebuiTranscriptHistoryOwner;
  readonly setTimer?: (callback: () => void, delayMs: number) => () => void;
  /** Injected clock and per-slice budget so settlement yields between batches. */
  readonly now?: () => number;
  readonly frameBudgetMs?: number;
}): ReplySettlementOwner {
  const { store, history } = deps;
  const now = deps.now ?? (() => Date.now());
  const frameBudgetMs = deps.frameBudgetMs ?? 4;
  const setTimer = deps.setTimer ?? ((callback, delay) => {
    const timer = setTimeout(callback, delay);
    return () => clearTimeout(timer);
  });
  const attempts = new Map<string, SettlementAttempt>();
  let unsubscribe: (() => void) | undefined;
  let disposed = false;
  let reconciling = false;
  let dirty = false;
  let resumeCancel: (() => void) | undefined;
  /** First session a budget-deferred slice still owes; avoids starving it. */
  let resumeSessionId: string | undefined;

  const releaseSession = (sessionId: string): void => {
    attempts.get(sessionId)?.cancel?.();
    attempts.delete(sessionId);
  };

  const refresh = (sessionId: string, attempt: SettlementAttempt): void => {
    if (disposed || attempts.get(sessionId) !== attempt || attempt.inFlight) return;
    attempt.cancel?.();
    attempt.cancel = undefined;
    attempt.inFlight = true;
    attempt.reads += 1;
    void history.synchronizePage(sessionId).finally(() => {
      if (disposed || attempts.get(sessionId) !== attempt) return;
      attempt.inFlight = false;
      reconcile();
    });
  };

  const reconcile = (): void => {
    if (disposed) return;
    dirty = true;
    if (reconciling) return;
    reconciling = true;
    try {
      while (dirty) {
        dirty = false;
        const deadline = now() + frameBudgetMs;
        let deferred = false;
        let processed = 0;
        const sessions = store.getSnapshot().sessions;
        for (const sessionId of attempts.keys())
          if (!sessions.has(sessionId)) releaseSession(sessionId);
        const entries = [...sessions.entries()];
        const resumeIndex = resumeSessionId === undefined
          ? -1
          : entries.findIndex(([sessionId]) => sessionId === resumeSessionId);
        for (let entryIndex = Math.max(0, resumeIndex); entryIndex < entries.length; entryIndex += 1) {
          const [sessionId, session] = entries[entryIndex]!;
          // Settlement runs one session slice per frame budget; the rest waits
          // for the next tick so a large retained set cannot become a long task.
          if (processed > 0 && now() >= deadline) {
            deferred = true;
            resumeSessionId = sessionId;
            break;
          }
          processed += 1;
          resumeSessionId = undefined;
          let attempt = attempts.get(sessionId);
          if (!attempt) {
            attempt = { reads: 0, inFlight: false };
            attempts.set(sessionId, attempt);
          }
          const { stream, transcript } = session;
          const records = session.reply.records;
          let retained = transcript.retainedMessages ?? [];
          const streamChanged = attempt.stream !== stream;
          const pageChanged = attempt.page !== transcript.page;
          if (streamChanged || pageChanged) {
            const previousReplacement = (attempt.stream as { historyReplacement?: number } | undefined)?.historyReplacement;
            if (stream.historyReplacement !== undefined && stream.historyReplacement !== previousReplacement) retained = [];
            const byId = new Map(retained.map((message) => [message.id, message]));
            if (streamChanged && stream.messageSource !== "history") for (const message of records) {
              // Goal-event bubbles are transient projections, not durable message identities.
              if (message.isGoal && message.id.startsWith("thread-goal-")) continue;
              byId.set(message.id, message);
            }
            const persisted = new Map((transcript.page.messages ?? []).map((message) => [message.msgId, message]));
            const next = [...byId.values()].filter((message) => {
              const durable = persisted.get(message.id);
              return !durable || !isReplyObservedPersisted(message, durable);
            });
            if (next.length !== retained.length || next.some((message, index) => message !== retained[index]))
              retained = next;
            attempt.stream = stream;
            attempt.page = transcript.page;
            if (streamChanged && !isTurnStreamLive(stream.phase)) attempt.reads = 0;
          }
          const activeIds = isTurnStreamLive(stream.phase)
            ? new Set(records.map((message) => message.id))
            : undefined;
          const pending = retained.some((message) => !activeIds?.has(message.id));
          const phase = pending
            ? attempt.reads >= 4 && !attempt.inFlight
              ? "failed"
              : transcript.synchronization?.phase === "failed"
                ? "failed"
                : "pending"
            : undefined;
          if (
            (retained !== transcript.retainedMessages &&
              (retained.length > 0 || transcript.retainedMessages !== undefined)) ||
            phase !== transcript.synchronization?.phase
          ) {
            store.updateSession(sessionId, (current) => ({
              ...current,
              transcript: {
                ...current.transcript,
                retainedMessages: retained,
                synchronization: phase
                  ? {
                      phase,
                      ...(phase === "failed"
                        ? { error: current.transcript.error ?? "History has not confirmed the observed reply content." }
                        : {}),
                    }
                  : undefined,
              },
            }));
          }
          if (!pending) {
            attempt.cancel?.();
            attempt.cancel = undefined;
            attempt.reads = 0;
          } else if (!attempt.inFlight && !attempt.cancel) {
            if (attempt.reads === 0) refresh(sessionId, attempt);
            else {
              const target = attempt;
              attempt.cancel = setTimer(() => {
                target.cancel = undefined;
                refresh(sessionId, target);
              }, phase === "failed" ? 5_000 : 700);
            }
          }
        }
        if (deferred) {
          dirty = true;
          if (!resumeCancel) {
            resumeCancel = setTimer(() => {
              resumeCancel = undefined;
              reconcile();
            }, 0);
          }
          break;
        }
      }
    } finally {
      reconciling = false;
    }
  };

  return {
    start: () => {
      if (disposed || unsubscribe) return;
      unsubscribe = store.subscribe(reconcile);
      reconcile();
    },
    retry: (sessionId) => {
      const attempt = attempts.get(sessionId);
      if (!attempt || disposed) return;
      attempt.cancel?.();
      attempt.cancel = undefined;
      attempt.reads = 0;
      store.updateSession(sessionId, (current) => ({
        ...current,
        transcript: { ...current.transcript, synchronization: { phase: "pending" } },
      }));
      reconcile();
    },
    invalidate: (sessionId, options) => {
      releaseSession(sessionId);
      const current = store.readSession(sessionId);
      attempts.set(sessionId, { stream: current.stream, page: current.transcript.page, reads: 0, inFlight: false });
      store.updateSession(sessionId, (current) => ({
        ...current,
        transcript: {
          ...current.transcript,
          retainedMessages: options?.preserveCurrentStream ? current.reply.records : [],
          synchronization: undefined,
        },
      }));
    },
    releaseSession,
    dispose: () => {
      disposed = true;
      unsubscribe?.();
      resumeCancel?.();
      resumeCancel = undefined;
      for (const sessionId of attempts.keys()) releaseSession(sessionId);
    },
  };
}

/**
 * Build the frame port the Turn sink writes reply content through.
 *
 * With no scheduler the port stays synchronous (the shape unit tests rely on).
 * With a scheduler, frames arriving in the same task coalesce into one
 * microtask commit and at most one commit is made per display frame; a commit
 * that merged enough frames is marked to settle without reveal animation.
 */
export function createReplyStreamFramePort(
  setReply: (update: (current: ReplyStreamState) => ReplyStreamState) => void,
  scheduler?: ReplyFrameScheduler,
  isCurrent?: () => boolean,
) {
  if (!scheduler) {
    return {
      accept: (frame: Parameters<typeof reduceReplyStreamFrame>[1]) => {
        if (isCurrent && !isCurrent()) return;
        setReply((current) => reduceReplyStreamFrame(current, frame));
      },
      replaceRecords: (records: readonly ReplyObservedRecord[]) => {
        if (isCurrent && !isCurrent()) return;
        setReply(() => ({ records }));
      },
    };
  }
  let pending: Parameters<typeof reduceReplyStreamFrame>[1][] = [];
  let scheduled = false;
  let frameCommitted = false;
  let resetScheduled = false;
  let seq = 0;

  const markCommitted = (): void => {
    frameCommitted = true;
    if (resetScheduled) return;
    resetScheduled = true;
    scheduler.requestFrame(() => {
      resetScheduled = false;
      frameCommitted = false;
      if (pending.length > 0) scheduleFlush();
    });
  };

  const flush = (): void => {
    scheduled = false;
    // A queued batch belongs to the stream attempt that accepted it. When the
    // attempt's lease was cleared or superseded before the frame arrived (a
    // rewind clearing the transcript, a new turn, a stop), the batch is stale:
    // committing it would resurrect records the clear just removed.
    if (isCurrent && !isCurrent()) {
      pending = [];
      return;
    }
    const frames = pending;
    pending = [];
    if (frames.length === 0) return;
    seq += 1;
    const commit: ReplyStreamCommit = {
      seq,
      frames: frames.length,
      ...(frames.length >= REPLY_BURST_FRAME_LIMIT ? { settleImmediately: true } : {}),
    };
    setReply((current) => {
      let next = current;
      for (const frame of frames) next = reduceReplyStreamFrame(next, frame);
      return { ...next, commit };
    });
    markCommitted();
  };

  const scheduleFlush = (): void => {
    if (scheduled) return;
    scheduled = true;
    if (!frameCommitted) scheduler.queueMicrotask(flush);
    else scheduler.requestFrame(flush);
  };

  return {
    accept: (frame: Parameters<typeof reduceReplyStreamFrame>[1]) => {
      if (isCurrent && !isCurrent()) return;
      pending.push(frame);
      scheduleFlush();
    },
    replaceRecords: (records: readonly ReplyObservedRecord[]) => {
      pending = [];
      scheduled = false;
      if (isCurrent && !isCurrent()) return;
      seq += 1;
      setReply(() => ({ records, commit: { seq, frames: 1 } }));
    },
  };
}
