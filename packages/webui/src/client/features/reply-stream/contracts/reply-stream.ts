// The reply stream slice: the observed reply records fed by stream frames and
// history seeding, plus the frame port the Turn stream sink writes through.

import type { WebuiStreamFrame } from "../../../../shared/contracts/stream.js";

/** One observed reply message, from a wire frame or a history seed. */
export interface ReplyObservedRecord {
  readonly id: string;
  readonly sourceMessageId?: string;
  readonly answer: string;
  readonly thinking: string;
  readonly timestamp?: number;
  readonly isGoal?: boolean;
  readonly toolCalls?: readonly Record<string, unknown>[];
  /** Ordered activity parts carried by the existing agent_message frame. */
  readonly parts?: readonly Record<string, unknown>[];
  /** Runtime-reported `TokenUsage` from the agent_message wire frame. */
  readonly usage?: Record<string, unknown>;
  /** Runtime context-window snapshot attached to the assistant message. */
  readonly contextUsage?: Record<string, unknown>;
  /** The server replays the user's own line as `msg-user-*`, rendered as a bubble. */
  readonly role?: "user";
}

export interface ReplyStreamState {
  readonly records: readonly ReplyObservedRecord[];
  /** The last committed batch of wire frames, when a scheduler was injected. */
  readonly commit?: ReplyStreamCommit;
}

export const initialReplyStreamState: ReplyStreamState = { records: [] };

/** Frame-budget constants for the reveal animation and the burst guard. */
export const REPLY_REVEAL_SLOT_COUNT = 4;
export const REPLY_REVEAL_RUN_MAX_CODE_POINTS = 24;
/** A commit that coalesced at least this many frames skips reveal animation. */
export const REPLY_BURST_FRAME_LIMIT = 50;

/** One commit's identity and size, read by the live view to settle a burst. */
export interface ReplyStreamCommit {
  readonly seq: number;
  readonly frames: number;
  readonly settleImmediately?: boolean;
}

/**
 * Browser scheduling primitives, injected so the application never touches the
 * DOM and tests can drive frames, microtasks and time by hand.
 */
export interface ReplyFrameScheduler {
  readonly now: () => number;
  readonly queueMicrotask: (callback: () => void) => void;
  readonly requestFrame: (callback: () => void) => () => void;
  readonly prefersReducedMotion?: () => boolean;
}

/** The write port the Turn sink uses to keep the reply slice in step with control state. */
export interface ReplyStreamFramePort {
  readonly accept: (frame: WebuiStreamFrame) => void;
  readonly replaceRecords: (records: readonly ReplyObservedRecord[]) => void;
}

/** Live execution facts attached to one rendered reply turn. */
export interface ReplyTurnLive {
  /** The turn is streaming and this row owns the live activity row. */
  readonly streaming: boolean;
  readonly processingStartedAtMs?: number;
  /** A running PTC program whose own row the projection hid. */
  readonly ptcProgramRunning?: boolean;
  /** The turn ended interrupted (aborted, error or refused): finalize without animation. */
  readonly interrupted?: boolean;
  /** This commit was a burst, so reveal is skipped while parsing continues. */
  readonly revealFinalized?: boolean;
}
