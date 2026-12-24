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
}

export const initialReplyStreamState: ReplyStreamState = { records: [] };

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
}
