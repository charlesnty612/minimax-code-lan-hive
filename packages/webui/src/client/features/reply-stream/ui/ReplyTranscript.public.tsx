// The static reply transcript list: renders settled reply turns through the
// single ReplyTurnRow component. It adds no wrapper DOM so rows stay direct
// children of the transcript stack.

import { Fragment, memo, type ReactElement, type ReactNode } from "react";
import type { ReplyTurn } from "../contracts/reply-model.js";
import type { WebuiTranscriptCommands } from "../../transcript/contracts/session-read-port.js";
import type { MarkdownFileReference } from "../../markdown/contracts/file-reference.js";
import type { WorkspacePanelCommand } from "../../workspace/contracts/panel-command.js";
import { ReplyTurnRow } from "./ReplyTurnRow.js";

export interface ReplyTranscriptProps {
  readonly turns: readonly ReplyTurn[];
  readonly workspaceDir?: string;
  readonly onOpenFile?: (input: { readonly sessionId: string; readonly workspaceDir: string; readonly reference: MarkdownFileReference }) => void;
  readonly onOpenTurnReview?: (command: Extract<WorkspacePanelCommand, { type: "open-turn-review" }>) => void;
  readonly transcriptCommands?: WebuiTranscriptCommands;
  /** Host-anchored content rendered after the matching turn (plan card). */
  readonly renderTurnAfter?: (turn: ReplyTurn) => ReactNode;
}

function ReplyTranscriptView({
  turns,
  workspaceDir,
  onOpenFile,
  onOpenTurnReview,
  transcriptCommands,
  renderTurnAfter,
}: ReplyTranscriptProps): ReactElement {
  return (
    <>
      {turns.map((turn) => (
        <Fragment key={turn.id}>
          <ReplyTurnRow
            turn={turn}
            workspaceDir={workspaceDir}
            onOpenFile={onOpenFile}
            onOpenTurnReview={onOpenTurnReview}
            transcriptCommands={transcriptCommands}
          />
          {renderTurnAfter?.(turn)}
        </Fragment>
      ))}
    </>
  );
}

/** Settled reply list rendered by the single static row component. */
export const ReplyTranscript = memo(ReplyTranscriptView);
