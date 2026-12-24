// The Turn control-plane stream state: which live turn this client is attached
// to, its phase, cursor and session-scoped facts — never the reply body, which
// lives in ReplyStreamState. Declared as a leaf contract so mechanisms and
// projections both name one shape.

import type { WebuiWorkspaceProgressState } from "../../workspace/contracts/progress.js";
import { initialWebuiWorkspaceProgress } from "../../workspace/contracts/progress.js";

export type TurnStreamPhase =
  | "idle"
  | "streaming"
  | "waiting"
  | "done"
  | "refused"
  | "error"
  | "reconnecting";

/** The one predicate for "this turn is still live". */
export function isTurnStreamLive(phase: TurnStreamPhase | undefined): boolean {
  return phase === "streaming" || phase === "waiting" || phase === "reconnecting";
}

/** Attribute lifecycle facts consistently across execution and its read models. */
export function matchesTurnStreamIdentity(
  current: { readonly turnId?: string } | undefined,
  incomingTurnId: string | undefined,
): boolean {
  if (incomingTurnId === undefined || current === undefined) return true;
  return current.turnId !== undefined && current.turnId === incomingTurnId;
}

/**
 * Which live stream this client holds for a session. `subscription` answers
 * "is this client attached"; `phase` answers "is a turn live". Kept separate
 * because a locally sent turn already owns a stream while another turn can start
 * without this client sending anything.
 */
export interface TurnStreamSubscription {
  /** `local-send` opened by sendMessage; `recovered` opened after an unseen start. */
  readonly owner: "local-send" | "recovered";
  /** Adopted from the first matching `session.start`; a local send starts without it. */
  readonly turnId?: string;
  /** Identifies the loop that owns this lease so a superseded loop's writes are fenced. */
  readonly generation: number;
}

export interface TurnStreamState {
  /**
   * Newest claim generation, kept past release: without it a superseded loop
   * would write again the instant the newer turn's `[DONE]` cleared the lease.
   */
  readonly lastClaimedGeneration?: number;
  readonly subscription?: TurnStreamSubscription;
  /** Turn start for the live elapsed row and the thinking counter. */
  readonly processingStartedAtMs?: number;
  readonly phase: TurnStreamPhase;
  /** Distinguish observed frames from a history seed during attachment/recovery. */
  readonly messageSource?: "stream" | "history";
  /** Explicit overflow replacement can remove messages from the observed timeline. */
  readonly historyReplacement?: number;
  readonly runtimeEvents: readonly Record<string, unknown>[];
  readonly actionDeltas: readonly Record<string, unknown>[];
  /** Latest session context snapshot, restored from history and refreshed live. */
  readonly contextUsage?: Record<string, unknown>;
  /** Session-scoped Todo/Subagent projection fed by workspace-progress events. */
  readonly workspaceProgress: WebuiWorkspaceProgressState;
  readonly status?: string;
  readonly refusal?: string;
  /** Last fully-applied frame-group cursor; only cursor-bearing frames advance it. */
  readonly cursor?: string;
  /** Server said the view fell behind; reload history before resubscribing. */
  readonly resumeRequired: boolean;
  /** The turn ended after frames were accepted and later frames may be missing. */
  readonly transcriptIncomplete: boolean;
}

export const initialTurnStreamState: TurnStreamState = {
  phase: "idle",
  runtimeEvents: [],
  actionDeltas: [],
  workspaceProgress: initialWebuiWorkspaceProgress,
  resumeRequired: false,
  transcriptIncomplete: false,
};

/** What a release may clear: scoped to a generation and/or turn when given. */
export interface TurnStreamReleaseScope {
  readonly generation?: number;
  readonly turnId?: string;
}

export type TurnStreamPayloadKind =
  | "empty"
  | "done"
  | "resume_overflow"
  | "heartbeat"
  | "agent_message"
  | "agent_message_chunk"
  | "session_status"
  | "generic_event";

export interface TurnStreamPayloadRecognised {
  readonly kind: TurnStreamPayloadKind;
  readonly event?: Record<string, unknown>;
}
