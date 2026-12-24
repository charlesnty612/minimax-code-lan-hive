// The turn-lifecycle view: opening a turn's stream, clearing it for a new
// task, recording what it carries and closing it.

import { initialTurnStreamState } from "../contracts/turn-stream.js";
import { releaseTurnSubscription } from "./stream-lease.js";
import type { TurnStreamState } from "../contracts/turn-stream.js";
import type { ReplyStreamState } from "../../reply-stream/contracts/reply-stream.js";
import type { WebuiTurnLifecycleCommands } from "../contracts/turn-command-views.js";
import type { WebuiStreamWriteTarget } from "./stream-phase-commands.js";

export interface WebuiTurnLifecycleTargets extends WebuiStreamWriteTarget {
  readonly setReply: (update: (current: ReplyStreamState) => ReplyStreamState) => void;
  readonly setSending: (sending: boolean) => void;
}

export function createWebuiTurnLifecycleCommands(
  targets: WebuiTurnLifecycleTargets,
): WebuiTurnLifecycleCommands {
  const { setStream, setReply, setSending } = targets;
  return {
    resetStreamForTurn: () => {
      // Clear the reply slice first: the settlement owner watches stream
      // identity and retains observed records when it changes, so resetting the
      // stream before clearing would make it re-retain the previous turn's
      // records from the not-yet-cleared reply slice.
      setReply(() => ({ records: [] }));
      setStream(() => ({
        ...initialTurnStreamState,
        phase: "streaming",
        processingStartedAtMs: Date.now(),
      }));
    },
    clearStream: () => {
      setReply(() => ({ records: [] }));
      setStream(() => initialTurnStreamState);
    },
    setStreamRefusal: (refusal) => setStream((current) => ({ ...current, refusal })),
    setTurnSending: (sending) => setSending(sending),
    releaseStreamSubscription: (generation) =>
      setStream((current) => releaseTurnSubscription(current, { generation })),
  };
}
