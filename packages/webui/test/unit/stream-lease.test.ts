// The stream lease: one generation counter (the mechanism) and the Turn-owned
// claim/release transitions.
//
// These pin the property the two modules' headers state: there is exactly one
// counter. Two claim paths stamp the same `lastClaimedGeneration` field — the
// Turn owner's `claimTurnLease` and the Turn bundle's
// `nextSubscriptionGeneration` — and `isWebuiLeaseGenerationCurrent` compares
// only the number. With two counters both starting at 0 and incrementing
// independently the numbers overlap, so a superseded claim answers "I am
// current". These tests fail if a second counter is reintroduced, whichever of
// the two modules it is reintroduced into.

import { describe, expect, it } from "vitest";

import { isWebuiLeaseGenerationCurrent, nextWebuiLeaseGeneration } from "../../src/client/conversation/stream-lease.js";
import { claimTurnLease } from "../../src/client/features/turn/application/stream-lease.js";
import { turnStreamBundle } from "../../src/client/features/turn/application/turn-stream-bundle.js";
import { initialTurnStreamState } from "../../src/client/features/turn/contracts/turn-stream.js";
import type { TurnStreamState } from "../../src/client/features/turn/contracts/turn-stream.js";

/** What a loop claim does, without a React store. */
function claimFromLoop(state: TurnStreamState): {
  state: TurnStreamState;
  generation: number;
} {
  const generation = turnStreamBundle.nextSubscriptionGeneration();
  return {
    generation,
    state: {
      ...state,
      lastClaimedGeneration: generation,
      subscription: { owner: "local-send", generation },
    },
  };
}

describe("stream lease — one generation counter", () => {
  it("hands out strictly increasing numbers across both claim paths", () => {
    const first = claimFromLoop(initialTurnStreamState);
    const second = claimTurnLease(first.state, "recovered");
    const third = claimFromLoop(second.state);

    expect(second.generation).toBeGreaterThan(first.generation);
    expect(third.generation).toBeGreaterThan(second.generation);
    // The bundle draws from the same counter the lease does, so no number is
    // ever handed out twice.
    expect(new Set([first.generation, second.generation, third.generation]).size).toBe(3);
  });

  it("does not let a lease claim share a number with a loop claim", () => {
    // With two counters this is exactly the collision: the loop takes 1 from its
    // own counter, the lease takes 1 from the other one.
    const loop = claimFromLoop(initialTurnStreamState);
    const lease = claimTurnLease(initialTurnStreamState, "recovered");
    expect(lease.generation).not.toBe(loop.generation);
  });

  it("marks a loop claim superseded once the lease claims", () => {
    const loop = claimFromLoop(initialTurnStreamState);
    expect(isWebuiLeaseGenerationCurrent(loop.state, loop.generation)).toBe(true);

    const lease = claimTurnLease(loop.state, "recovered");
    expect(isWebuiLeaseGenerationCurrent(lease.state, loop.generation)).toBe(false);
    expect(isWebuiLeaseGenerationCurrent(lease.state, lease.generation)).toBe(true);
  });

  it("marks a lease claim superseded once the loop claims", () => {
    const lease = claimTurnLease(initialTurnStreamState, "recovered");
    const loop = claimFromLoop(lease.state);

    expect(isWebuiLeaseGenerationCurrent(loop.state, lease.generation)).toBe(false);
    expect(isWebuiLeaseGenerationCurrent(loop.state, loop.generation)).toBe(true);
  });

  it("keeps the fence honest against the raw counter too", () => {
    const generation = nextWebuiLeaseGeneration();
    const state: TurnStreamState = {
      ...initialTurnStreamState,
      lastClaimedGeneration: generation,
      subscription: { owner: "local-send", generation },
    };
    expect(isWebuiLeaseGenerationCurrent(state, generation)).toBe(true);
    expect(isWebuiLeaseGenerationCurrent(state, generation - 1)).toBe(false);
  });
});
