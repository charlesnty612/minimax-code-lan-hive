import { describe, expect, it } from "vitest";

import { createWebuiSessionStore } from "../../src/client/application/session-store.js";
import { createWebuiReplySettlementOwner } from "../../src/client/features/reply-stream/application/reply-settlement.public.js";
import { initialTurnStreamState } from "../../src/client/features/turn/contracts/turn-stream.js";
import type { WebuiTranscriptHistoryOwner } from "../../src/client/conversation/transcript-history.js";
import type { WebuiClientMessagePage } from "../../src/client/features/transcript/contracts/message-view.js";

const flush = async () => {
  for (let index = 0; index < 6; index += 1) await Promise.resolve();
};

function makeOwner(page: WebuiClientMessagePage = {}) {
  const store = createWebuiSessionStore();
  const timers: Array<{ callback: () => void; delayMs: number }> = [];
  let synchronizeCalls = 0;
  const history = {
    synchronizePage: async () => {
      synchronizeCalls += 1;
      return { status: "stale" as const };
    },
  } as unknown as WebuiTranscriptHistoryOwner;
  const owner = createWebuiReplySettlementOwner({
    store,
    history,
    setTimer: (callback, delayMs) => {
      const timer = { callback, delayMs };
      timers.push(timer);
      return () => {
        const index = timers.indexOf(timer);
        if (index >= 0) timers.splice(index, 1);
      };
    },
  });
  store.updateSession("s1", (current) => ({
    ...current,
    stream: { ...initialTurnStreamState, phase: "done" },
    reply: { records: [{ id: "m1", answer: "live", thinking: "" }] },
    transcript: { ...current.transcript, page, loading: false },
  }));
  return {
    owner,
    store,
    timers,
    synchronizeCalls: () => synchronizeCalls,
  };
}

describe("reply settlement owner", () => {
  it("samples a delayed reply commit after the stream and page have already settled", async () => {
    const harness = makeOwner({ messages: [{ msgId: "m1", role: "assistant", msgContent: "live" }] });
    harness.owner.start();
    expect(harness.synchronizeCalls()).toBe(0);
    harness.store.updateSession("s1", (current) => ({
      ...current,
      reply: { records: [{ id: "m1", answer: "live tail", thinking: "" }] },
    }));
    await flush();
    const session = harness.store.readSession("s1");
    expect(session.transcript.retainedMessages).toEqual(session.reply.records);
    expect(session.transcript.synchronization?.phase).toBe("pending");
    expect(harness.synchronizeCalls()).toBe(1);
    expect(harness.timers[0]?.delayMs).toBe(700);
    harness.owner.dispose();
  });

  it("does not revive invalidated or replaced content across separate stream and reply writes", async () => {
    const { store, owner, timers, synchronizeCalls } = makeOwner();
    owner.start();
    owner.invalidate("s1");
    store.updateSession("s1", (current) => ({ ...current, stream: { ...current.stream } }));
    expect(store.readSession("s1").transcript.retainedMessages).toEqual([]);
    store.updateSession("s1", (current) => ({
      ...current,
      stream: { ...current.stream, messageSource: "history", historyReplacement: 1 },
    }));
    store.updateSession("s1", (current) => ({
      ...current,
      reply: { records: [{ id: "seed", answer: "from history", thinking: "" }] },
    }));
    store.updateSession("s1", (current) => ({
      ...current,
      stream: { ...current.stream, messageSource: "stream", phase: "streaming" },
    }));
    const fresh = { id: "fresh", answer: "new", thinking: "" };
    store.updateSession("s1", (current) => ({
      ...current,
      reply: { records: [...current.reply.records, fresh] },
    }));
    await flush();
    expect(store.readSession("s1").transcript.retainedMessages).toEqual([fresh]);
    expect(synchronizeCalls()).toBe(1);
    expect(timers).toEqual([]);
    owner.dispose();
  });

  it("keeps an observed reply until durable history covers it, then clears it", async () => {
    const harness = makeOwner();
    harness.owner.start();
    await flush();

    let session = harness.store.readSession("s1");
    expect(session.transcript.retainedMessages?.map((record) => record.id)).toEqual(["m1"]);
    expect(session.transcript.synchronization?.phase).toBe("pending");
    expect(harness.synchronizeCalls()).toBe(1);

    // Still absent from history: the retry timer is scheduled.
    expect(harness.timers).toHaveLength(1);
    expect(harness.timers[0]?.delayMs).toBe(700);

    // A page that now covers the observed content clears retention and sync state.
    harness.store.updateSession("s1", (current) => ({
      ...current,
      transcript: {
        ...current.transcript,
        page: { messages: [{ msgId: "m1", role: "assistant", msgContent: "live" }] },
      },
    }));
    await flush();
    session = harness.store.readSession("s1");
    expect(session.transcript.retainedMessages).toEqual([]);
    expect(session.transcript.synchronization).toBeUndefined();
    harness.owner.dispose();
  });

  it("does not retain history-sourced records and skips vanished sessions", async () => {
    const store = createWebuiSessionStore();
    let calls = 0;
    const owner = createWebuiReplySettlementOwner({
      store,
      history: {
        synchronizePage: async () => {
          calls += 1;
          return { status: "stale" as const };
        },
      } as unknown as WebuiTranscriptHistoryOwner,
      setTimer: () => () => {},
    });
    store.updateSession("s1", (current) => ({
      ...current,
      stream: { ...initialTurnStreamState, phase: "done", messageSource: "history" },
      reply: { records: [{ id: "m1", answer: "live", thinking: "" }] },
      transcript: { ...current.transcript, page: {}, loading: false },
    }));
    owner.start();
    await flush();
    expect(store.readSession("s1").transcript.retainedMessages).toBeUndefined();
    expect(calls).toBe(0);

    store.purgeSession("s1");
    await flush();
    owner.dispose();
  });

  it("marks repeated synchronization attempts failed, then retry starts over", async () => {
    const harness = makeOwner();
    harness.owner.start();
    await flush();

    for (let attempt = 2; attempt <= 4; attempt += 1) {
      const timer = harness.timers[0];
      expect(timer).toBeDefined();
      harness.timers.shift();
      timer!.callback();
      await flush();
      expect(harness.synchronizeCalls()).toBe(attempt);
    }

    let session = harness.store.readSession("s1");
    expect(session.transcript.synchronization?.phase).toBe("failed");
    expect(session.transcript.synchronization?.error).toBeDefined();
    expect(harness.timers[0]?.delayMs).toBe(5000);

    const retry = harness.timers[0];
    harness.store.updateSession("s1", (current) => ({
      ...current,
      reply: { records: [{ id: "m1", answer: "updated", thinking: "" }] },
    }));
    session = harness.store.readSession("s1");
    expect(session.transcript.retainedMessages).toEqual(session.reply.records);
    expect(session.transcript.synchronization?.phase).toBe("failed");
    expect(harness.timers[0]).toBe(retry);

    harness.owner.retry("s1");
    await flush();
    session = harness.store.readSession("s1");
    expect(session.transcript.synchronization?.phase).toBe("pending");
    expect(harness.synchronizeCalls()).toBe(5);
    harness.owner.dispose();
  });

  it("invalidate controls whether the current stream is preserved", () => {
    const harness = makeOwner();
    harness.owner.invalidate("s1", { preserveCurrentStream: true });
    expect(harness.store.readSession("s1").transcript.retainedMessages?.map((record) => record.id)).toEqual(["m1"]);
    expect(harness.store.readSession("s1").transcript.synchronization).toBeUndefined();

    harness.owner.invalidate("s1");
    expect(harness.store.readSession("s1").transcript.retainedMessages).toEqual([]);
    harness.owner.releaseSession("s1");
    harness.owner.dispose();
  });

  it("yields between session slices on the frame budget and resumes where it stopped", async () => {
    const store = createWebuiSessionStore();
    const timers: Array<{ callback: () => void; delayMs: number }> = [];
    let tick = 0;
    const owner = createWebuiReplySettlementOwner({
      store,
      history: {
        synchronizePage: () => new Promise<never>(() => undefined),
      } as unknown as WebuiTranscriptHistoryOwner,
      now: () => {
        const value = tick;
        tick += 100;
        return value;
      },
      frameBudgetMs: 4,
      setTimer: (callback, delayMs) => {
        const timer = { callback, delayMs };
        timers.push(timer);
        return () => {
          const index = timers.indexOf(timer);
          if (index >= 0) timers.splice(index, 1);
        };
      },
    });
    for (const id of ["s1", "s2", "s3"]) {
      store.updateSession(id, (current) => ({
        ...current,
        stream: { ...initialTurnStreamState, phase: "done" },
        reply: { records: [{ id: `m-${id}`, answer: "live", thinking: "" }] },
        transcript: { ...current.transcript, loading: false },
      }));
    }
    owner.start();
    await flush();
    expect(store.readSession("s1").transcript.retainedMessages?.map((record) => record.id)).toEqual(["m-s1"]);
    expect(store.readSession("s2").transcript.retainedMessages).toBeUndefined();
    expect(store.readSession("s3").transcript.retainedMessages).toBeUndefined();
    const first = timers.find((timer) => timer.delayMs === 0);
    expect(first).toBeDefined();
    timers.splice(timers.indexOf(first!), 1);
    first!.callback();
    await flush();
    expect(store.readSession("s2").transcript.retainedMessages?.map((record) => record.id)).toEqual(["m-s2"]);
    expect(store.readSession("s3").transcript.retainedMessages).toBeUndefined();
    const second = timers.find((timer) => timer.delayMs === 0);
    expect(second).toBeDefined();
    timers.splice(timers.indexOf(second!), 1);
    second!.callback();
    await flush();
    expect(store.readSession("s3").transcript.retainedMessages?.map((record) => record.id)).toEqual(["m-s3"]);
    owner.dispose();
  });

  it("stops listening after dispose", async () => {
    const harness = makeOwner();
    harness.owner.start();
    await flush();
    const before = harness.synchronizeCalls();
    harness.owner.dispose();
    harness.store.updateSession("s1", (current) => ({
      ...current,
      reply: { records: [{ id: "m2", answer: "late", thinking: "" }] },
    }));
    await flush();
    expect(harness.synchronizeCalls()).toBe(before);
  });
});
