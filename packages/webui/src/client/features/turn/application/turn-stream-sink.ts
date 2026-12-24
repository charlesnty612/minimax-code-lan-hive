// The Turn-owned delivery sink: the one module that turns a delivery attempt's
// frames, history and outcomes into changes to the session's control-plane
// stream record, and forwards the same frames to the reply-stream port.
//
// The generation fence travels with the writer: the sink is built from the
// writer's own `setStream`, so a superseded attempt cannot write over the turn
// that replaced it. Reply records follow control state only when the frame was
// accepted by the current generation.

import type { WebuiStreamFrame } from "../../../../shared/contracts/stream.js";
import type {
  WebuiDeliveryFailure,
  WebuiDeliverySink,
} from "../../../../shared/contracts/delivery.js";
import { isWebuiLeaseGenerationCurrent } from "../../../conversation/stream-lease.js";
import type {
  WebuiClientMessagePage,
} from "../../transcript/contracts/message-view.js";
import type {
  TurnStreamReleaseScope,
  TurnStreamState,
  TurnStreamSubscription,
} from "../contracts/turn-stream.js";
import type { ReplyStreamFramePort } from "../../reply-stream/contracts/reply-stream.js";
import { anchorTurnHistory, replaceTurnHistory } from "../projection/turn-recovery.js";
import { turnStreamBundle } from "./turn-stream-bundle.js";

export function buildTurnStreamSink(
  setStream: (update: (current: TurnStreamState) => TurnStreamState) => void,
  replyPort?: ReplyStreamFramePort,
  bundle: {
    readonly nextSubscriptionGeneration: () => number;
    readonly reduceFrame: (
      state: TurnStreamState,
      frame: WebuiStreamFrame,
    ) => TurnStreamState;
    readonly releaseSubscription: (
      state: TurnStreamState,
      scope?: TurnStreamReleaseScope,
    ) => TurnStreamState;
  } = turnStreamBundle,
  options: {
    readonly clearRefusalOnAnchor?: boolean;
    readonly onHistoryReplacement?: (page: WebuiClientMessagePage) => void;
  } = {},
): WebuiDeliverySink {
  const clearRefusalOnAnchor = options.clearRefusalOnAnchor ?? true;
  let generation: number | undefined;
  // "Am I still the newest claimer": a completion releases the lease mid-attempt,
  // so ownership visibility is not the fence — the last claimed generation is.
  const mine = (current: TurnStreamState): boolean =>
    isWebuiLeaseGenerationCurrent(current, generation);

  const refuse = (reason: string, transcriptIncomplete: boolean): void =>
    setStream((current) =>
      mine(current)
        ? { ...current, phase: "refused", refusal: reason, transcriptIncomplete }
        : current,
    );

  return {
    claim: (owner, attachId) => {
      if (generation !== undefined) return generation;
      const next = bundle.nextSubscriptionGeneration();
      generation = next;
      const subscriptionOwner = owner as TurnStreamSubscription["owner"];
      setStream((current) => ({
        ...current,
        lastClaimedGeneration: next,
        subscription: {
          owner: subscriptionOwner,
          generation: next,
          ...(attachId ? { turnId: attachId } : {}),
        },
      }));
      return next;
    },

    accept: (frame) => {
      let accepted = false;
      setStream((current) => {
        if (!mine(current)) return current;
        accepted = true;
        return bundle.reduceFrame(current, frame);
      });
      if (accepted) replyPort?.accept(frame);
    },

    begin: () =>
      setStream((current) =>
        mine(current) ? { ...current, phase: "streaming" } : current,
      ),

    recovering: () =>
      setStream((current) =>
        mine(current) ? { ...current, phase: "reconnecting" } : current,
      ),

    // Seed an attempt attaching to a turn this client did not start: only the
    // latest user turn and everything after it is projected and shown.
    anchor: (page) => {
      const seed = anchorTurnHistory(page);
      let accepted = false;
      setStream((current) => {
        if (!mine(current)) return current;
        accepted = true;
        return {
          ...current,
          phase: "streaming",
          messageSource: "history",
          processingStartedAtMs: seed.startedAtMs ?? Date.now(),
          resumeRequired: false,
          ...(seed.contextUsage ? { contextUsage: seed.contextUsage } : {}),
          ...(clearRefusalOnAnchor ? { refusal: undefined } : {}),
        };
      });
      if (accepted) replyPort?.replaceRecords(seed.records);
    },

    // A mid-turn resync after the server said the view fell too far behind: no
    // fresh processing timestamp and no refusal reset.
    replace: (page) => {
      const records = replaceTurnHistory(page);
      let accepted = false;
      setStream((current) => {
        if (!mine(current)) return current;
        accepted = true;
        return {
          ...current,
          messageSource: "history",
          historyReplacement: (current.historyReplacement ?? 0) + 1,
        };
      });
      if (!accepted) return;
      replyPort?.replaceRecords(records);
      options.onHistoryReplacement?.(page as WebuiClientMessagePage);
    },

    complete: () =>
      setStream((current) => (mine(current) ? { ...current, phase: "done" } : current)),

    fail: (failure: WebuiDeliveryFailure) =>
      refuse(
        failure.reason,
        failure.origin === "sink" && failure.acceptedFrames > 0,
      ),

    release: () => {
      if (generation === undefined) return;
      setStream((current) => bundle.releaseSubscription(current, { generation }));
    },
  };
}
