import { describe, expect, it } from "vitest";

import {
  initialTurnStreamState,
  isTurnStreamLive,
  type TurnStreamState,
} from "../../src/client/features/turn/contracts/turn-stream.js";
import {
  claimTurnSubscription,
  decideTurnSessionStart,
  isTurnSubscriptionProbeCurrent,
  matchesTurnTerminal,
  ownsTurnStreamGeneration,
  reduceTurnStreamFrame,
  resolveTurnSubscriptionRecheck,
  settleAbortedTurnStream,
  settleStaleTurnSubscription,
} from "../../src/client/features/turn/projection/turn-stream.js";
import {
  anchorTurnHistory,
  replaceTurnHistory,
} from "../../src/client/features/turn/projection/turn-recovery.js";
import { buildTurnStreamSink } from "../../src/client/features/turn/application/turn-stream-sink.js";
import {
  claimTurnLease,
  releaseTurnSubscription,
} from "../../src/client/features/turn/application/stream-lease.js";
import {
  initialReplyStreamState,
  type ReplyStreamState,
} from "../../src/client/features/reply-stream/contracts/reply-stream.js";

function frame(payload: unknown, cursor?: string) {
  return {
    ...(cursor ? { cursor } : {}),
    dataJson: typeof payload === "string" ? payload : JSON.stringify(payload),
  };
}

describe("turn stream projection", () => {
  it("leaves state untouched for empty or malformed payloads", () => {
    const initial = initialTurnStreamState;
    expect(reduceTurnStreamFrame(initial, {})).toBe(initial);
    expect(reduceTurnStreamFrame(initial, frame("{not json"))).toBe(initial);
  });

  it("reduces heartbeat, chunk, error and runtime event frames", () => {
    const heartbeat = reduceTurnStreamFrame(initialTurnStreamState, frame({ type: 10 }));
    expect(heartbeat.phase).toBe("streaming");

    const chunk = reduceTurnStreamFrame(initialTurnStreamState, frame({
      type: 6,
      agent_message_chunk: { msg_id: "m1", msg_content: "hi" },
    }));
    expect(chunk.phase).toBe("streaming");
    expect(chunk.messageSource).toBe("stream");

    const error = reduceTurnStreamFrame(initialTurnStreamState, frame({
      type: "session.error",
      error: "boom",
    }));
    expect(error.phase).toBe("error");
    expect(error.refusal).toBe("boom");

    const runtime = reduceTurnStreamFrame(initialTurnStreamState, frame({
      type: "runtime-event",
      event: "x",
    }));
    expect(runtime.phase).toBe("streaming");
    expect(runtime.runtimeEvents).toHaveLength(1);
  });

  it("reads context usage from the latest nested agent message", () => {
    const next = reduceTurnStreamFrame(initialTurnStreamState, frame({
      type: 2,
      agent_message: {
        messages: [
          { msg_id: "a", context_usage: { usedTokens: 1 } },
          { msg_id: "b", contextUsage: { usedTokens: 2 } },
        ],
      },
    }));
    expect(next.contextUsage).toEqual({ usedTokens: 2 });
    expect(next.phase).toBe("streaming");
    expect(next.messageSource).toBe("stream");
  });

  it("clears the subscription on [DONE] and flags resume overflow", () => {
    const claimed = claimTurnLease(initialTurnStreamState, "local-send", "turn-1");
    const done = reduceTurnStreamFrame(claimed.state, frame("[DONE]"));
    expect(done.phase).toBe("done");
    expect(done.subscription).toBeUndefined();
    expect(done.lastClaimedGeneration).toBe(claimed.generation);

    const overflow = reduceTurnStreamFrame(claimed.state, frame({ type: "resume_overflow" }));
    expect(overflow.phase).toBe("reconnecting");
    expect(overflow.resumeRequired).toBe(true);
    expect(isTurnStreamLive(overflow.phase)).toBe(true);
  });

  it("applies data effects before the cursor and reports both checkpoints", () => {
    const seen: Array<[string, string | undefined]> = [];
    const next = reduceTurnStreamFrame(
      { ...initialTurnStreamState, phase: "streaming" },
      {
        cursor: "c2",
        dataJson: JSON.stringify({ type: 10 }),
        messageActionDeltas: [{ id: "d1" }],
      },
      { probe: (snapshot, checkpoint) => seen.push([checkpoint, snapshot.cursor]) },
    );
    expect(next.cursor).toBe("c2");
    expect(next.actionDeltas).toEqual([{ id: "d1" }]);
    expect(seen).toEqual([["after-data", undefined], ["after-cursor", "c2"]]);
  });

  it("decides session.start handling and stamps turn ids onto a claim", () => {
    const idle = initialTurnStreamState;
    expect(decideTurnSessionStart(idle, "turn-1")).toBe("attach");

    const local = claimTurnLease(idle, "local-send").state;
    expect(decideTurnSessionStart(local, undefined)).toBe("hold");
    expect(decideTurnSessionStart(local, "turn-1")).toBe("claim");
    const claimed = claimTurnSubscription(local, "turn-1");
    expect(claimed.subscription?.turnId).toBe("turn-1");
    expect(claimTurnSubscription(claimed, "turn-2")).toBe(claimed);
    expect(decideTurnSessionStart(claimed, "turn-1")).toBe("hold");
    expect(decideTurnSessionStart(claimed, "turn-2")).toBe("recheck");
  });

  it("owns and settles leases by generation and turn scope", () => {
    const claimed = claimTurnLease(initialTurnStreamState, "recovered", "turn-1");
    expect(ownsTurnStreamGeneration(claimed.state, undefined)).toBe(true);
    expect(ownsTurnStreamGeneration(claimed.state, claimed.generation)).toBe(true);
    expect(ownsTurnStreamGeneration(claimed.state, claimed.generation + 1)).toBe(false);
    expect(isTurnSubscriptionProbeCurrent(claimed.state.subscription, claimed.state.subscription)).toBe(true);
    expect(isTurnSubscriptionProbeCurrent(claimed.state.subscription, { ...claimed.state.subscription!, generation: 999 })).toBe(false);

    expect(releaseTurnSubscription(claimed.state, { generation: claimed.generation + 1 })).toBe(claimed.state);
    expect(releaseTurnSubscription(claimed.state, { turnId: "other" })).toBe(claimed.state);
    const released = releaseTurnSubscription(claimed.state, { generation: claimed.generation, turnId: "turn-1" });
    expect(released.subscription).toBeUndefined();
    expect(released.lastClaimedGeneration).toBe(claimed.generation);

    const aborted = settleAbortedTurnStream(claimed.state);
    expect(aborted.phase).toBe("done");
    expect(aborted.status).toBe("aborted");
    expect(aborted.subscription).toBeUndefined();
    expect(aborted.lastClaimedGeneration).toBeUndefined();

    expect(matchesTurnTerminal(claimed.state, "turn-1")).toBe(true);
    expect(matchesTurnTerminal(claimed.state, "turn-2")).toBe(false);
    expect(matchesTurnTerminal(idleState(), "turn-2")).toBe(true);

    expect(settleStaleTurnSubscription(claimed.state, claimed.generation + 1)).toBe(claimed.state);
    const stale = settleStaleTurnSubscription(claimed.state, claimed.generation);
    expect(stale.phase).toBe("idle");
    expect(stale.subscription).toBeUndefined();
  });

  it("resolves a mismatched lease against the active turn probe", () => {
    const owned = { owner: "local-send" as const, generation: 1 };
    expect(resolveTurnSubscriptionRecheck(owned, undefined)).toBe("release");
    expect(resolveTurnSubscriptionRecheck(owned, { turnId: "t", busyReason: "compaction" })).toBe("release");
    expect(resolveTurnSubscriptionRecheck(owned, { turnId: "t", busyReason: "turn" })).toBe("hold");
    expect(resolveTurnSubscriptionRecheck({ ...owned, owner: "recovered" }, { turnId: "t", busyReason: "turn" })).toBe("retarget");
    expect(resolveTurnSubscriptionRecheck({ ...owned, turnId: "t" }, { turnId: "t", busyReason: "turn" })).toBe("hold");
    expect(resolveTurnSubscriptionRecheck({ ...owned, turnId: "t" }, { turnId: "u", busyReason: "turn" })).toBe("retarget");
  });

  it("anchors the latest user turn and replaces the whole page", () => {
    const page = {
      messages: [
        { msgId: "old-user", role: "user", msgContent: "old" },
        { msgId: "old-assistant", role: "assistant", msgContent: "old answer" },
        { msgId: "msg-user-2", role: "user", msgContent: "latest", timestamp: 1234 },
        { msgId: "a-live", role: "assistant", msgContent: "streaming" },
      ],
    };
    const seed = anchorTurnHistory(page);
    expect(seed.records.map((record) => record.id)).toEqual(["msg-user-2", "a-live"]);
    expect(seed.records[0]?.role).toBe("user");
    expect(seed.startedAtMs).toBe(1234);

    const replaced = replaceTurnHistory(page);
    expect(replaced.map((record) => record.id)).toEqual([
      "old-user",
      "old-assistant",
      "msg-user-2",
      "a-live",
    ]);
    expect(replaceTurnHistory(undefined)).toEqual([]);
  });
});

function idleState(): TurnStreamState {
  return initialTurnStreamState;
}

let sinkGeneration = 0;

function makeSinkHarness(options?: { clearRefusalOnAnchor?: boolean; onHistoryReplacement?: (page: unknown) => void }) {
  let stream = initialTurnStreamState;
  let reply: ReplyStreamState = initialReplyStreamState;
  const written: ReplyStreamState[] = [];
  const setStream = (update: (current: TurnStreamState) => TurnStreamState) => {
    stream = update(stream);
  };
  const setReply = (update: (current: ReplyStreamState) => ReplyStreamState) => {
    reply = update(reply);
    written.push(reply);
  };
  const sink = buildTurnStreamSink(setStream, {
    bundle: {
      nextSubscriptionGeneration: () => (sinkGeneration += 1),
      reduceFrame: (current, nextFrame) => reduceTurnStreamFrame(current, nextFrame),
      releaseSubscription: (current, scope) => releaseTurnSubscription(current, scope),
    },
    ...options,
    frameHost: { setReply, readStream: () => stream },
  });
  return { sink, written, read: () => stream, setStream: (next: TurnStreamState) => { stream = next; } };
}

describe("turn stream sink", () => {
  it("claims once, gates frames by generation and forwards accepted frames only", () => {
    const harness = makeSinkHarness();
    const first = harness.sink.claim("local-send");
    expect(first).toBe(1);
    expect(harness.sink.claim("local-send")).toBe(1);

    harness.sink.accept(frame({ type: 10 }));
    expect(harness.read().phase).toBe("streaming");
    expect(harness.written).toHaveLength(1);

    // A newer claim fences the superseded attempt out of both stream and reply.
    const newer = makeSinkHarness();
    newer.setStream(harness.read());
    const superseding = newer.sink.claim("recovered", "turn-2");
    harness.setStream(newer.read());
    harness.sink.accept(frame({ type: 10 }));
    expect(harness.written).toHaveLength(1);
    expect(harness.read().subscription?.generation).toBe(superseding);
  });

  it("anchors and replaces history through the reply port", () => {
    const replacements: unknown[] = [];
    const harness = makeSinkHarness({ onHistoryReplacement: (page) => replacements.push(page) });
    harness.sink.claim("recovered");
    harness.sink.anchor({
      messages: [
        { msgId: "msg-user-1", role: "user", msgContent: "q", timestamp: 50 },
        { msgId: "a1", role: "assistant", msgContent: "a" },
      ],
    });
    expect(harness.read().messageSource).toBe("history");
    expect(harness.read().processingStartedAtMs).toBe(50);
    expect(harness.written[0]?.records.map((record) => record.id)).toEqual(["msg-user-1", "a1"]);

    const page = { messages: [{ msgId: "m1", msgContent: "only" }] };
    harness.sink.replace(page);
    expect(harness.read().historyReplacement).toBe(1);
    expect(harness.written[1]?.records.map((record) => record.id)).toEqual(["m1"]);
    expect(replacements).toEqual([page]);
  });

  it("classifies incomplete transcripts and releases by generation", () => {
    const harness = makeSinkHarness();
    const claim = harness.sink.claim("local-send");
    harness.sink.accept(frame({ type: 10 }));
    harness.sink.fail({ origin: "transport", reason: "dropped", acceptedFrames: 1 });
    expect(harness.read().phase).toBe("refused");
    expect(harness.read().transcriptIncomplete).toBe(false);

    const second = makeSinkHarness();
    second.sink.claim("local-send");
    second.sink.accept(frame({ type: 10 }));
    second.sink.fail({ origin: "sink", reason: "threw", acceptedFrames: 1 });
    expect(second.read().transcriptIncomplete).toBe(true);

    const third = makeSinkHarness();
    third.sink.claim("local-send");
    third.sink.fail({ origin: "sink", reason: "threw before frames", acceptedFrames: 0 });
    expect(third.read().transcriptIncomplete).toBe(false);

    harness.sink.release();
    expect(harness.read().subscription).toBeUndefined();
    expect(harness.read().lastClaimedGeneration).toBe(claim);
  });
});
