// The Turn-owned lease transitions over the control-plane stream state. The
// generation counter and currency predicate stay in the conversation mechanism;
// what an attempt is attached to is this business's.

import type {
  TurnStreamReleaseScope,
  TurnStreamState,
  TurnStreamSubscription,
} from "../contracts/turn-stream.js";
import { nextWebuiLeaseGeneration } from "../../../conversation/stream-lease.js";

/** Who is claiming a session's stream. */
export type TurnLeaseOwner = TurnStreamSubscription["owner"];

export interface TurnLeaseClaimResult {
  readonly state: TurnStreamState;
  readonly generation: number;
}

/** Claim the session's stream for an attempt and stamp the newest generation. */
export function claimTurnLease(
  state: TurnStreamState,
  owner: TurnLeaseOwner,
  turnId?: string,
): TurnLeaseClaimResult {
  const generation = nextWebuiLeaseGeneration();
  return {
    generation,
    state: {
      ...state,
      lastClaimedGeneration: generation,
      subscription: {
        owner,
        generation,
        ...(turnId ? { turnId } : {}),
      },
    },
  };
}

/** Release the lease, scoped to a generation and/or turn when one is given. */
export function releaseTurnSubscription(
  state: TurnStreamState,
  scope?: TurnStreamReleaseScope,
): TurnStreamState {
  const owned = state.subscription;
  if (owned === undefined) return state;
  if (scope?.generation !== undefined && owned.generation !== scope.generation)
    return state;
  if (scope?.turnId !== undefined && owned.turnId !== scope.turnId) return state;
  return { ...state, subscription: undefined };
}
