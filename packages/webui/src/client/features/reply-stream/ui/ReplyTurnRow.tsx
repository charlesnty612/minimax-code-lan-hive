// Static settled-turn row. It renders one immutable ReplyTurn with the
// historical DOM contract and no entry/live animation. Edit, rewind, fork, and
// miniapp suggestion behaviour match the retained message actions.

import { Fragment, memo, useCallback, useMemo, useRef, useState, type ReactElement } from "react";
import { useWebuiBrowserCapabilities } from "../../../bindings/browser-capabilities.js";
import type {
  WebuiGetSessionForkOptionsResult,
  WebuiGetSessionRewindPreviewResult,
  WebuiTurnDiffView,
} from "../../../../shared/contracts/session.js";
import type { WebuiTranscriptCommands } from "../../transcript/contracts/session-read-port.js";
import type { MarkdownFileReference } from "../../markdown/contracts/file-reference.js";
import { projectWebuiDiffFiles } from "../../../projection/common/diff-workspace-boundary.js";
import type { WorkspacePanelCommand } from "../../workspace/contracts/panel-command.js";
import type { ReplyAssistantTurn, ReplyTurn, ReplyUserTurn } from "../contracts/reply-model.js";
import type { ReplyTurnLive } from "../contracts/reply-stream.js";
import type { ShownReplySurfaces } from "./ReplyStreamMarkdown.js";
import { WebuiIconCommandGoal } from "../../../shell/icons.js";
import {
  WebuiMessageActions,
  WebuiRewindDialog,
} from "../../transcript/ui/MessageActions.public.js";
import { WebuiQuestionnaireResponse } from "../../transcript/ui/QuestionnaireResponse.public.js";
import { MiniAppSuggestionCard } from "../../transcript/ui/MiniAppSuggestionCard.public.js";
import {
  readReplyMiniAppSuggestion,
  stripReplyMiniAppSuggestionText,
} from "../projection/miniapp-blocks.public.js";
import {
  buildWebuiEditRequest,
  buildWebuiMessageForkRequest,
  buildWebuiRewindRequest,
  webuiClientRequestId,
} from "../../sessions/projection/action-requests.public.js";
import { WebuiButton } from "../../../ui/button.js";
import { FeedbackLiveRegion } from "../../../ui/feedback.js";
import { WebuiDialog, WebuiDialogActions } from "../../../ui/dialog.js";
import { WebuiField, WebuiTextarea, WebuiTextInput, useWebuiFormValidation } from "../../../ui/field.js";
import { WebuiInline, WebuiStack } from "../../../ui/layout-primitives.js";
import { useWebuiToastError } from "../../../ui/toast.js";
import { ReplyAssistantBody } from "./ReplyAssistantBody.js";
import type { ResolveActivityResource } from "./ReplyProcessBlocks.js";

interface ReplyTurnRowProps {
  readonly turn: ReplyTurn;
  readonly workspaceDir?: string;
  readonly onOpenFile?: (input: { readonly sessionId: string; readonly workspaceDir: string; readonly reference: MarkdownFileReference }) => void;
  readonly onOpenTurnReview?: (command: Extract<WorkspacePanelCommand, { type: "open-turn-review" }>) => void;
  readonly transcriptCommands?: WebuiTranscriptCommands;
  readonly resolveActivityResource?: ResolveActivityResource;
  readonly live?: ReplyTurnLive;
  readonly shownSurfaces?: ShownReplySurfaces;
}

function sameReplyTurnLive(previous: ReplyTurnLive | undefined, next: ReplyTurnLive | undefined): boolean {
  if (previous === next) return true;
  if (!previous || !next) return false;
  return previous.streaming === next.streaming &&
    previous.processingStartedAtMs === next.processingStartedAtMs &&
    previous.ptcProgramRunning === next.ptcProgramRunning &&
    previous.revealFinalized === next.revealFinalized;
}

function areReplyTurnRowPropsEqual(previous: ReplyTurnRowProps, next: ReplyTurnRowProps): boolean {
  return previous.workspaceDir === next.workspaceDir &&
    previous.onOpenFile === next.onOpenFile &&
    previous.onOpenTurnReview === next.onOpenTurnReview &&
    previous.transcriptCommands === next.transcriptCommands &&
    previous.resolveActivityResource === next.resolveActivityResource &&
    previous.turn === next.turn &&
    sameReplyTurnLive(previous.live, next.live) &&
    previous.shownSurfaces === next.shownSurfaces;
}

function ReplyTurnRowView({
  turn,
  transcriptCommands = {},
  resolveActivityResource,
  workspaceDir,
  onOpenFile,
  onOpenTurnReview,
  live,
  shownSurfaces,
}: ReplyTurnRowProps): ReactElement | null {
  const { dom, dataDir } = useWebuiBrowserCapabilities();
  const messageId = turn.messageId;
  const role = turn.role;
  const sessionId = turn.sessionId;
  const timestamp = turn.timestamp;
  const questionnaire = turn.questionnaire;
  const userTurn: ReplyUserTurn | undefined = turn.role === "user" ? turn : undefined;
  const assistantTurn: ReplyAssistantTurn | undefined = turn.role === "assistant" ? turn : undefined;
  const userText = userTurn?.userText ?? "";
  const isGoal = userTurn?.isGoal;
  const actions = userTurn?.actions ?? assistantTurn?.actions;
  const rawAnswers = useMemo(
    () => (assistantTurn ? assistantTurn.answers.map((answer) => answer.text) : undefined),
    [assistantTurn],
  );
  const miniappSuggestion = useMemo(
    () => (assistantTurn
      ? readReplyMiniAppSuggestion({
          ...(sessionId ? { sessionId } : {}),
          messageId,
          ...(assistantTurn.tools ? { tools: assistantTurn.tools } : {}),
          ...(rawAnswers ? { answers: rawAnswers } : {}),
        })
      : undefined),
    [assistantTurn, messageId, rawAnswers, sessionId],
  );
  const displayAnswers = useMemo(
    () => (assistantTurn ? stripReplyMiniAppSuggestionText(rawAnswers) ?? [] : []),
    [assistantTurn, rawAnswers],
  );
  const turnId = assistantTurn?.turnId;
  const initialDiff = assistantTurn?.initialDiff;
  const assistantMessageId = initialDiff?.sourceMessageId ?? messageId;

  const [editing, setEditing] = useState(false);
  const [editText, setEditText] = useState(userText);
  const [rewindOpen, setRewindOpen] = useState(false);
  const [rewindPreview, setRewindPreview] = useState<WebuiGetSessionRewindPreviewResult>();
  const [rewindLoading, setRewindLoading] = useState(false);
  const [mutationBusy, setMutationBusy] = useState(false);
  const [mutationError, setMutationError] = useState<string>();
  const [forkTitle, setForkTitle] = useState("");
  const [forkOpen, setForkOpen] = useState(false);
  const [forkOptions, setForkOptions] = useState<WebuiGetSessionForkOptionsResult>();
  const forkTitleEdited = useRef(false);
  const { errors: editErrors, validateRequired, clearFieldError } = useWebuiFormValidation();
  useWebuiToastError(
    role === "assistant" && !rewindOpen && !forkOpen ? mutationError : undefined,
  );
  const openRewind = () => {
    setRewindOpen(true);
    setRewindPreview(undefined);
    setMutationError(undefined);
    if (!sessionId || !transcriptCommands.getSessionRewindPreview) return;
    setRewindLoading(true);
    void transcriptCommands.getSessionRewindPreview({ id: sessionId, userMessageId: messageId })
      .then(setRewindPreview)
      .catch((error: unknown) => setMutationError(error instanceof Error ? error.message : String(error)))
      .finally(() => setRewindLoading(false));
  };
  const confirmRewind = (rewindTurnDiff: boolean) => {
    if (!sessionId || !transcriptCommands.rewindSession || !actions?.rewind) return;
    setMutationBusy(true);
    void transcriptCommands.rewindSession(buildWebuiRewindRequest(sessionId, messageId, webuiClientRequestId("rewind"), rewindTurnDiff))
      .then(() => { setRewindOpen(false); })
      .catch((error: unknown) => setMutationError(error instanceof Error ? error.message : String(error)))
      .finally(() => setMutationBusy(false));
  };
  const submitEdit = () => {
    if (!sessionId || !transcriptCommands.editSessionMessage || !(actions?.edit ?? actions?.rewind)) return;
    if (!validateRequired([{ name: "text", label: "消息内容", value: editText }])) return;
    const request = buildWebuiEditRequest(sessionId, messageId, webuiClientRequestId("edit"), editText);
    if (!request) return;
    setMutationBusy(true);
    void transcriptCommands.editSessionMessage(request)
      .then(() => { setEditing(false); })
      .catch((error: unknown) => setMutationError(error instanceof Error ? error.message : String(error)))
      .finally(() => setMutationBusy(false));
  };
  const confirmFork = () => {
    if (!sessionId || !transcriptCommands.forkSession || forkOptions?.canFork === false) return;
    setMutationBusy(true);
    void transcriptCommands.forkSession(buildWebuiMessageForkRequest(sessionId, messageId, webuiClientRequestId("fork"), forkTitle))
      .then(() => { setForkOpen(false); })
      .catch((error: unknown) => setMutationError(error instanceof Error ? error.message : String(error)))
      .finally(() => setMutationBusy(false));
  };
  const openFork = () => {
    setForkOpen(true);
    setForkOptions(undefined);
    forkTitleEdited.current = false;
    setForkTitle("");
    if (!sessionId || !transcriptCommands.getSessionForkOptions) return;
    void transcriptCommands.getSessionForkOptions({ id: sessionId, assistantMessageId: assistantMessageId ?? messageId })
      .then((nextOptions) => {
        setForkOptions(nextOptions);
        if (nextOptions.suggestedTitle && !forkTitleEdited.current) setForkTitle(nextOptions.suggestedTitle);
      })
      .catch((error: unknown) => setMutationError(error instanceof Error ? error.message : String(error)));
  };
  const handleOpenFile = useCallback(
    (reference: MarkdownFileReference) => {
      if (sessionId && workspaceDir) onOpenFile?.({ sessionId, workspaceDir, reference });
    },
    [onOpenFile, sessionId, workspaceDir],
  );
  const handleOpenTurnReview = useCallback(
    (review: WebuiTurnDiffView, selectedPath?: string) => {
      if (!sessionId || !workspaceDir) return;
      onOpenTurnReview?.({ type: "open-turn-review", sessionId, workspaceDir, messageId, assistantMessageId: review.sourceMessageId ?? assistantMessageId ?? messageId, ...(turnId ? { turnId } : {}), ...(review.changeSetId ? { changeSetId: review.changeSetId } : {}), files: projectWebuiDiffFiles(review.fileChanges, workspaceDir, { dataDir, sessionId }), ...(selectedPath ? { selectedPath } : {}) });
    },
    [assistantMessageId, dataDir, messageId, onOpenTurnReview, sessionId, turnId, workspaceDir],
  );
  const actionRole: "user" | "assistant" = role === "user" ? "user" : "assistant";
  const actionProps = {
    role: actionRole,
    messageId,
    copyText: actionRole === "user" ? userText : rawAnswers?.join("\n\n") ?? "",
    actions,
    onRewind: actionRole === "user" ? openRewind : undefined,
    onEdit: actionRole === "user" ? () => { setEditText(userText); validateRequired([]); setEditing(true); } : undefined,
    onFork: actionRole === "assistant" ? openFork : undefined,
    timestamp,
  };
  const forkDialog = (
    <WebuiDialog id="fork-dialog" open={forkOpen} title="复制为新会话" description={forkOptions?.unavailableReason ?? "保留当前上下文，在新会话中继续"} onClose={() => setForkOpen(false)} dismissOnEscape portalTarget={dom.portalTarget()} testId="fork-dialog" width="compact" footer={<WebuiDialogActions>
      <WebuiButton variant="secondary" onClick={() => setForkOpen(false)} disabled={mutationBusy}>取消</WebuiButton>
      <WebuiButton variant="primary" onClick={confirmFork} disabled={mutationBusy || forkOptions?.canFork === false}>复制并进入</WebuiButton>
    </WebuiDialogActions>}>
        <WebuiTextInput aria-label="会话名称" value={forkTitle} onChange={(event) => { forkTitleEdited.current = true; setForkTitle(event.target.value); }} placeholder="使用简短且不同的名称，便于识别" disabled={forkOptions?.canFork === false} />
    </WebuiDialog>
  );
  if (role === "questionnaire") {
    return questionnaire ? (
      <WebuiQuestionnaireResponse
        messageId={messageId}
        summary={questionnaire.summary}
        timestamp={questionnaire.timestamp}
      />
    ) : null;
  }
  if (role === "user") {
    return (
      <Fragment>
        {questionnaire ? (
          <WebuiQuestionnaireResponse
            messageId={messageId}
            summary={questionnaire.summary}
            timestamp={questionnaire.timestamp}
          />
        ) : null}
        <div
          className="webui-message group relative"
          data-webui-message-root={messageId}
          data-webui-message-role="user"
          data-webui-pending-queue-item={userTurn?.queueSend?.itemId}
          data-webui-queue-send-phase={userTurn?.queueSend?.phase}
          data-testid="message-item"
          data-role="user"
          data-message-id={messageId}
          data-webui-goal-message={isGoal ? "true" : undefined}
          data-message-timestamp={timestamp}
        >
          <WebuiInline align="stretch" justify="end" className="w-full">
            <WebuiStack gap="small" align="end" className="w-full">
              {editing ? (
                <WebuiStack gap="medium" className="webui-user-inline-editor" data-testid="user-message-inline-editor">
                  <WebuiField label="消息内容" required error={editErrors.text} control={(props) => <WebuiTextarea {...props} className="webui-user-inline-editor-control" value={editText} placeholder="编辑消息内容" onChange={(event) => { setEditText(event.target.value); clearFieldError("text"); }} autoFocus />} />
                  <div className="webui-inline-editor-actions"><WebuiButton variant="secondary" onClick={() => { validateRequired([]); setEditing(false); }} disabled={mutationBusy}>取消</WebuiButton><WebuiButton variant="primary" onClick={submitEdit} disabled={mutationBusy || !(actions?.edit ?? actions?.rewind)}>发送</WebuiButton></div>
                </WebuiStack>
              ) : <div
                className="webui-user-bubble rounded-[16px] px-3 py-2 max-w-[80%]"
                data-webui-user-bubble="true"
              >
                <div className="webui-user-text-clamp">
                  <p
                    className="webui-user-text"
                    data-webui-message-kind="user"
                    data-webui-user-text="true"
                  >
                    {isGoal ? (
                      <span className="webui-user-goal-label" data-webui-goal-label="true">
                        <WebuiIconCommandGoal aria-hidden="true" />
                        <span>Goal</span>
                      </span>
                    ) : null}
                    <span>{userText}</span>
                  </p>
                </div>
              </div>}
              {userTurn?.queueSend ? (
                <WebuiStack gap="small" align="end">
                  <FeedbackLiveRegion className="text-text_default_secondary text-size_12">
                    {userTurn.queueSend.phase === "pending" ? "正在立即发送" : userTurn.queueSend.phase === "accepted" ? "已受理，等待处理" : userTurn.queueSend.phase === "failed" ? "立即发送失败" : "发送结果待确认"}
                    {userTurn.queueSend.error ? `：${userTurn.queueSend.error}` : ""}
                  </FeedbackLiveRegion>
                  {userTurn.queueSend.phase === "failed" && sessionId && transcriptCommands.retryQueueSend ? <WebuiButton variant="secondary" onClick={() => transcriptCommands.retryQueueSend!(sessionId, userTurn.queueSend!.itemId)}>重试发送</WebuiButton> : null}
                  {userTurn.queueSend.phase === "unknown" && sessionId && transcriptCommands.recheckQueueSend ? <WebuiButton variant="secondary" onClick={() => transcriptCommands.recheckQueueSend!(sessionId)}>重新核对</WebuiButton> : null}
                </WebuiStack>
              ) : !editing ? <WebuiMessageActions {...actionProps} /> : null}
              <WebuiRewindDialog open={rewindOpen} messageId={messageId} preview={rewindPreview} loading={rewindLoading} error={mutationError} busy={mutationBusy} mutationBlocked={!actions?.rewind} onClose={() => setRewindOpen(false)} onConfirm={confirmRewind} />
            </WebuiStack>
          </WebuiInline>
        </div>
      </Fragment>
    );
  }
  if (!assistantTurn) return null;
  return (
    <div
      className="webui-message group relative"
      data-webui-message-root={messageId}
      data-webui-message-role="assistant"
      data-testid="message-item"
      data-role="assistant"
      data-message-id={messageId}
    >
      <ReplyAssistantBody
        turn={assistantTurn}
        displayAnswers={displayAnswers}
        workspaceDir={workspaceDir}
        onOpenFile={handleOpenFile}
        onOpenTurnReview={handleOpenTurnReview}
        live={live}
        shownSurfaces={shownSurfaces}
        sessionId={sessionId}
        resolveActivityResource={resolveActivityResource}
      />
      {miniappSuggestion && sessionId ? (
        <MiniAppSuggestionCard
          suggestion={miniappSuggestion}
          sessionId={sessionId}
          commands={transcriptCommands}
        />
      ) : null}
      <WebuiMessageActions {...actionProps} />
      {forkDialog}
    </div>
  );
}

export const ReplyTurnRow = memo(ReplyTurnRowView, areReplyTurnRowPropsEqual);
