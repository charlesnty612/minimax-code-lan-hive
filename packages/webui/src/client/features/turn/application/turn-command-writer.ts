// A turn's stream writer, built from the store writer that owns the record.
// The sink is built inside this factory from the writer's own setStream /
// setReply, so the generation fence travels with the writer.

import { buildTurnStreamSink } from "./turn-stream-sink.js";
import type { WebuiTurnCommandWriter } from "../contracts/turn-command-views.js";
import type { TurnStreamState } from "../contracts/turn-stream.js";
import type { ReplyFrameScheduler, ReplyStreamState } from "../../reply-stream/contracts/reply-stream.js";
import { createWebuiTurnLifecycleCommands } from "./turn-lifecycle-commands.js";
import type { WebuiClientMessagePage } from "../../transcript/contracts/message-view.js";

interface WebuiTurnWriterTarget {
  readonly kind: "session" | "home";
  readonly sessionId?: string;
  readonly readStream?: () => TurnStreamState;
  readonly setStream: (update: (current: TurnStreamState) => TurnStreamState) => void;
  readonly setReply: (update: (current: ReplyStreamState) => ReplyStreamState) => void;
  readonly setSending: (sending: boolean) => void;
  readonly migrateToSession?: (sessionId: string) => {
    readonly kind: "session";
    readonly sessionId?: string;
    readonly readStream?: () => TurnStreamState;
    readonly setStream: (update: (current: TurnStreamState) => TurnStreamState) => void;
    readonly setReply: (update: (current: ReplyStreamState) => ReplyStreamState) => void;
    readonly setSending: (sending: boolean) => void;
  };
}

export function createWebuiTurnCommands(
  writer: WebuiTurnWriterTarget,
  replaceHistory?: (sessionId: string, page: WebuiClientMessagePage) => void,
  frameScheduler?: ReplyFrameScheduler,
): WebuiTurnCommandWriter {
  const lifecycle = createWebuiTurnLifecycleCommands({
    setStream: writer.setStream,
    setReply: writer.setReply,
    setSending: writer.setSending,
  });
  return {
    kind: writer.kind,
    createSink: (options) => buildTurnStreamSink(
      writer.setStream,
      undefined,
      undefined,
      {
        ...options,
        frameHost: {
          setReply: writer.setReply,
          ...(frameScheduler ? { scheduler: frameScheduler } : {}),
          ...(writer.readStream ? { readStream: writer.readStream } : {}),
        },
        ...(replaceHistory ? { onHistoryReplacement: (page: WebuiClientMessagePage) => {
          if (!writer.sessionId) throw new Error("A history replacement requires the session writer identity");
          replaceHistory(writer.sessionId, page);
        } } : {}),
      },
    ),
    resetStreamForTurn: lifecycle.resetStreamForTurn,
    setStreamRefusal: lifecycle.setStreamRefusal,
    setTurnSending: lifecycle.setTurnSending,
    ...(writer.migrateToSession
      ? {
          migrateToSession: (sessionId: string) =>
            createWebuiTurnCommands(writer.migrateToSession!(sessionId), replaceHistory, frameScheduler),
        }
      : {}),
  };
}
