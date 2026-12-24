// The stream-state transforms the delivery sink applies, bundled.

import { recogniseTurnStreamPayload, reduceTurnStreamFrame } from "../projection/turn-stream.js";
import { nextWebuiLeaseGeneration } from "../../../conversation/stream-lease.js";
import { releaseTurnSubscription } from "./stream-lease.js";

/** The default bundle: the control-plane stream-state functions, injected. */
export const turnStreamBundle = {
  nextSubscriptionGeneration: nextWebuiLeaseGeneration,
  recognisePayload: recogniseTurnStreamPayload,
  reduceFrame: reduceTurnStreamFrame,
  releaseSubscription: releaseTurnSubscription,
};
