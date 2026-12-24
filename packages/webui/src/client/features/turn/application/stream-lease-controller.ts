// Binds the single turn-lease implementation to the session store, so the
// coordinators speak in session ids while the fencing rules stay in one pure
// module (`stream-lease.ts`).

import type { TurnStreamState } from "../contracts/turn-stream.js";
import type { WebuiSessionStore } from "../../../application/session-store.js";
import { isWebuiLeaseGenerationCurrent } from "../../../conversation/stream-lease.js";
import {
  claimTurnLease,
  releaseTurnSubscription,
  type TurnLeaseOwner,
} from "./stream-lease.js";
import type { TurnStreamReleaseScope } from "../contracts/turn-stream.js";

export interface WebuiStreamLeaseController {
  /** Claim the session's stream; returns the generation the claimant owns. */
  claim: (sessionId: string, owner: TurnLeaseOwner, turnId?: string) => number;
  /** Release the lease, optionally scoped to a generation or turn. */
  release: (sessionId: string, scope?: TurnStreamReleaseScope) => void;
  /** Whether `generation` is still the newest claimant for the session. */
  isCurrent: (sessionId: string, generation: number | undefined) => boolean;
}

export function createWebuiStreamLeaseController(
  store: WebuiSessionStore,
): WebuiStreamLeaseController {
  return {
    claim: (sessionId, owner, turnId) => {
      const result = claimTurnLease(store.readSession(sessionId).stream, owner, turnId);
      store.updateSession(sessionId, (current) => ({
        ...current,
        stream: result.state,
      }));
      return result.generation;
    },
    release: (sessionId, scope) => {
      store.updateSession(sessionId, (current) => ({
        ...current,
        stream: releaseTurnSubscription(current.stream, scope),
      }));
    },
    isCurrent: (sessionId, generation) =>
      isWebuiLeaseGenerationCurrent(store.readSession(sessionId).stream, generation),
  };
}
