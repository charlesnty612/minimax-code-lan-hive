// Turn control-plane projection: lease decisions and the frame reducer for the
// control facts only (phase, cursor, context usage, workspace progress). Reply
// records are folded by `features/reply-stream/projection/streaming-reply.ts`.

import type { WebuiStreamFrame } from "../../../../shared/contracts/stream.js";
import { recordValue } from "../../../contracts/value-readers.js";
import {
  reduceWebuiWorkspaceProgressEvent,
  reduceWebuiWorkspaceProgressMessage,
} from "../../workspace/contracts/progress.js";
import {
  initialTurnStreamState,
  matchesTurnStreamIdentity,
  type TurnStreamPayloadKind,
  type TurnStreamPayloadRecognised,
  type TurnStreamReleaseScope,
  type TurnStreamState,
  type TurnStreamSubscription,
} from "../contracts/turn-stream.js";

export type {
  TurnStreamPayloadKind,
  TurnStreamPayloadRecognised,
  TurnStreamReleaseScope,
  TurnStreamState,
  TurnStreamSubscription,
} from "../contracts/turn-stream.js";

/**
 * What a `session.start` event means for this client's stream.
 *
 * - `attach` — nobody owns a stream; the server started a turn we did not initiate.
 * - `claim` — our own send already holds a stream that has not learned its turn id.
 * - `hold` — we already track this exact turn.
 * - `recheck` — we hold another turn's lease; the active-turn probe decides.
 */
export type TurnSessionStartDecision = "attach" | "claim" | "hold" | "recheck";

export function decideTurnSessionStart(
  state: TurnStreamState,
  turnId: string | undefined,
): TurnSessionStartDecision {
  const owned = state.subscription;
  if (!owned) return "attach";
  if (owned.turnId === undefined) return turnId === undefined ? "hold" : "claim";
  if (turnId === undefined || owned.turnId === turnId) return "hold";
  return "recheck";
}

/** Adopts the turn id reported by `session.start` onto an open subscription. */
export function claimTurnSubscription(
  state: TurnStreamState,
  turnId: string | undefined,
): TurnStreamState {
  const owned = state.subscription;
  if (!owned || owned.turnId !== undefined || turnId === undefined) return state;
  return { ...state, subscription: { ...owned, turnId } };
}

export interface TurnActiveTurnLike {
  readonly turnId: string;
  readonly busyReason: "turn" | "compaction";
}

/** What a successful stop does to the stream state: clear the lease and the claim marker. */
export function settleAbortedTurnStream(state: TurnStreamState): TurnStreamState {
  return {
    ...state,
    phase: "done",
    status: "aborted",
    subscription: undefined,
    lastClaimedGeneration: undefined,
  };
}

/**
 * Whether a loop that claimed `generation` still owns the session's stream.
 * A loop that never claimed one answers true so cleanup cannot strand `sending`.
 */
export function ownsTurnStreamGeneration(
  state: TurnStreamState,
  generation: number | undefined,
): boolean {
  if (generation === undefined) return true;
  return state.lastClaimedGeneration === generation;
}

export type TurnSubscriptionRecheck = "hold" | "release" | "retarget";

export function resolveTurnSubscriptionRecheck(
  owned: TurnStreamSubscription,
  active: TurnActiveTurnLike | undefined,
): TurnSubscriptionRecheck {
  if (!active || active.busyReason !== "turn") return "release";
  if (owned.turnId === undefined) {
    return owned.owner === "local-send" ? "hold" : "retarget";
  }
  if (owned.turnId === active.turnId) return "hold";
  return "retarget";
}

/** Whether a terminal lifecycle event still describes the turn this client follows. */
export function matchesTurnTerminal(
  state: TurnStreamState,
  turnId: string | undefined,
): boolean {
  return matchesTurnStreamIdentity(state.subscription, turnId);
}

export function isTurnSubscriptionProbeCurrent(
  captured: TurnStreamSubscription | undefined,
  current: TurnStreamSubscription | undefined,
): boolean {
  if (captured === undefined || current === undefined) return false;
  return current.generation === captured.generation;
}

/** Settle a lease whose turn the authoritative active-turn read no longer sees. */
export function settleStaleTurnSubscription(
  state: TurnStreamState,
  generation: number,
): TurnStreamState {
  if (
    state.subscription?.generation !== generation ||
    state.lastClaimedGeneration !== generation
  ) return state;
  return {
    ...state,
    phase: "idle",
    subscription: undefined,
    lastClaimedGeneration: undefined,
  };
}

function text(value: Record<string, unknown>, keys: readonly string[]): string {
  for (const key of keys)
    if (typeof value[key] === "string") return value[key] as string;
  return "";
}

function contextUsageRecord(value: Record<string, unknown>): Record<string, unknown> | undefined {
  const direct = value.context_usage ?? value.contextUsage;
  return direct && typeof direct === "object" && !Array.isArray(direct)
    ? direct as Record<string, unknown>
    : undefined;
}

const NO_PAYLOAD: TurnStreamPayloadRecognised = { kind: "empty" };

/** Recognise a frame's `dataJson` body; the single parse site for reducer and loop. */
export function recogniseTurnStreamPayload(
  dataJson: string | undefined,
): TurnStreamPayloadRecognised {
  const payload = dataJson?.trim();
  if (!payload) return NO_PAYLOAD;
  if (payload === "[DONE]") return { kind: "done" };
  let parsed: unknown;
  try {
    parsed = JSON.parse(payload);
  } catch {
    return { kind: "generic_event" };
  }
  const event = recordValue(parsed);
  if (!event) return { kind: "generic_event" };
  if (event.type === "resume_overflow") return { kind: "resume_overflow" };
  return { kind: "generic_event", event };
}

/** Apply every non-cursor effect from one frame; cursor is applied last. */
export function applyTurnFrameData(
  state: TurnStreamState,
  frame: WebuiStreamFrame,
): TurnStreamState {
  let next: TurnStreamState = state;
  if (frame.messageActionDeltas)
    next = { ...next, actionDeltas: [...next.actionDeltas, ...frame.messageActionDeltas] };
  const recognised = recogniseTurnStreamPayload(frame.dataJson);
  if (recognised.kind === "empty") return next;
  if (recognised.kind === "done") return { ...next, phase: "done", subscription: undefined };
  if (recognised.kind === "resume_overflow") {
    return { ...next, phase: "reconnecting", resumeRequired: true };
  }
  const event = recognised.event;
  if (!event) return next;
  const workspaceProgress = reduceWebuiWorkspaceProgressEvent(next.workspaceProgress, event);
  next = { ...next, workspaceProgress };
  const type = event.type;
  if (type === 10 || type === "heartbeat") return { ...next, phase: "streaming" };
  if (type === 2 || type === "agent_message") {
    const message = recordValue(event.agent_message) ?? recordValue(event.agentMessage);
    if (!message) return next;
    const nestedMessages = Array.isArray(message.messages) ? message.messages : undefined;
    const contextUsage = nestedMessages
      ? [...nestedMessages].reverse().map((item) => {
          const entry = recordValue(item);
          return entry ? contextUsageRecord(entry) : undefined;
        }).find((usage) => usage !== undefined)
      : contextUsageRecord(message);
    const reducedProgress = nestedMessages
      ? nestedMessages.reduce((progress, item) => {
          const nested = recordValue(item);
          return nested ? reduceWebuiWorkspaceProgressMessage(progress, nested) : progress;
        }, next.workspaceProgress)
      : reduceWebuiWorkspaceProgressMessage(next.workspaceProgress, message);
    return {
      ...next,
      phase: "streaming",
      messageSource: "stream",
      workspaceProgress: reducedProgress,
      ...(contextUsage ? { contextUsage } : {}),
    };
  }
  if (type === 6 || type === "agent_message_chunk") {
    const message = recordValue(event.agent_message_chunk) ?? recordValue(event.agentMessageChunk);
    return message ? { ...next, phase: "streaming", messageSource: "stream" } : next;
  }
  if (type === "session_status" || type === 3 || type === 4) {
    const status = recordValue(event.session_status);
    return {
      ...next,
      phase: "streaming",
      status: text(status ?? event, ["type", "status"]) || undefined,
    };
  }
  if (type === "session.error" || type === "session_error") {
    return { ...next, phase: "error", refusal: text(event, ["error", "message", "reason"]) || undefined };
  }
  if (type === "runtime-event" || type === "action-required" || typeof type === "string")
    return { ...next, phase: "streaming", runtimeEvents: [...next.runtimeEvents, event] };
  return next;
}

export function applyTurnFrameCursor(
  state: TurnStreamState,
  frame: WebuiStreamFrame,
): TurnStreamState {
  if (frame.cursor === undefined || frame.cursor === state.cursor) return state;
  return { ...state, cursor: frame.cursor };
}

export type TurnStreamReduceCheckpoint = "after-data" | "after-cursor";

export interface TurnStreamReduceOptions {
  readonly probe?: (
    snapshot: TurnStreamState,
    checkpoint: TurnStreamReduceCheckpoint,
  ) => void;
}

/** Pure reduction of the mixed session stream; malformed payloads are ignored. */
export function reduceTurnStreamFrame(
  state: TurnStreamState,
  frame: WebuiStreamFrame,
  options?: TurnStreamReduceOptions,
): TurnStreamState {
  const next = applyTurnFrameData(state, frame);
  options?.probe?.(next, "after-data");
  const withCursor = applyTurnFrameCursor(next, frame);
  options?.probe?.(withCursor, "after-cursor");
  return withCursor;
}

export { initialTurnStreamState };
