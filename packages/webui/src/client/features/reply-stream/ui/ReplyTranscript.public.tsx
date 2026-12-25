// The reply transcript: the static ReplyTranscript list and the live
// WebuiReplyTranscript container that renders history, the live stream and
// queued sends through one ReplyTurn model and one row component.

import { Fragment, memo, useEffect, useMemo, useRef, useState, type ReactElement, type ReactNode } from "react";
import { IconChevronUp } from "@tabler/icons-react";
import type { ReplyTurn } from "../contracts/reply-model.js";
import type { WebuiTranscriptCommands } from "../../transcript/contracts/session-read-port.js";
import type { MarkdownFileReference } from "../../markdown/contracts/file-reference.js";
import type { WorkspacePanelCommand } from "../../workspace/contracts/panel-command.js";
import type { WebuiClientMessagePage } from "../../transcript/contracts/message-view.js";
import type { WebuiQuestionnaireRequest } from "../../../../shared/contracts/interactions.js";
import { ReplyTurnRow } from "./ReplyTurnRow.js";
import { ReplyAfterQueryStreamingPlaceholder, ReplyActivityIndicator } from "./ReplyActivityIndicator.public.js";
import type { ShownReplySurfaces } from "./ReplyStreamMarkdown.js";
import { projectReplyLayout } from "../projection/reply-layout.js";
import {
  useWebuiSessionQuestionnaire,
  useWebuiSessionReply,
  useWebuiSessionStream,
  useWebuiSessionTranscript,
  useWebuiTranscriptHistoryOwner,
  useWebuiTranscriptSettlementOwner,
} from "../../../bindings/use-session-state.js";
import { WebuiButton } from "../../../ui/button.js";
import { FeedbackBusy, FeedbackEmpty, FeedbackLiveRegion } from "../../../ui/feedback.js";
import { WebuiInline, WebuiStack } from "../../../ui/layout-primitives.js";
import { useWebuiToastError } from "../../../ui/toast.js";
import { scrollWebuiTargetIntoView } from "../../../bindings/browser-effects.js";
import { transcriptViewport, useWebuiTranscriptScroll } from "../../transcript/bindings/use-transcript-scroll.public.js";
import { ChatSkeleton } from "../../transcript/ui/TranscriptSkeletons.public.js";
import { TurnNavigator, type TurnNavigatorPreview } from "../../transcript/ui/TurnNavigator.public.js";
import { WebuiTranscriptPlanDelivery } from "../../transcript/ui/PlanDelivery.public.js";
import { formatWebuiMessageTimestamp } from "../../transcript/projection/message-timestamp.public.js";
import { isWebuiPlanReviewRequest } from "../../interactions/contracts/plan-mode.js";
import { MarkdownWorkspaceFileUrlProvider } from "../../markdown/ui/MarkdownDocument.public.js";

export interface ReplyTranscriptProps {
  readonly turns: readonly ReplyTurn[];
  readonly workspaceDir?: string;
  readonly onOpenFile?: (input: { readonly sessionId: string; readonly workspaceDir: string; readonly reference: MarkdownFileReference }) => void;
  readonly onOpenTurnReview?: (command: Extract<WorkspacePanelCommand, { type: "open-turn-review" }>) => void;
  readonly transcriptCommands?: WebuiTranscriptCommands;
  /** Host-anchored content rendered after the matching turn (plan card). */
  readonly renderTurnAfter?: (turn: ReplyTurn) => ReactNode;
  readonly liveByTurnId?: ReadonlyMap<string, import("../contracts/reply-stream.js").ReplyTurnLive>;
  readonly shownSurfaces?: ShownReplySurfaces;
}

function ReplyTranscriptView({
  turns,
  workspaceDir,
  onOpenFile,
  onOpenTurnReview,
  transcriptCommands,
  renderTurnAfter,
  liveByTurnId,
  shownSurfaces,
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
            live={liveByTurnId?.get(turn.id)}
            shownSurfaces={shownSurfaces}
          />
          {renderTurnAfter?.(turn)}
        </Fragment>
      ))}
    </>
  );
}

/** Settled reply list rendered by the single static row component. */
export const ReplyTranscript = memo(ReplyTranscriptView);

export function turnNavigatorAnchorSelector(turnId: string): string {
  return `[data-message-id="${turnId.replace(/["\\]/g, "\\$&")}"]`;
}

export const TURN_NAVIGATOR_FLASH_CLASS = "webui-turn-jump-flash";
const TURN_NAVIGATOR_FLASH_MS = 1200;

export function revealTurnNavigatorAnchor(
  target: { scrollIntoView(options?: ScrollIntoViewOptions): void; readonly classList: { add(token: string): void; remove(token: string): void } },
  flashMs = TURN_NAVIGATOR_FLASH_MS,
): void {
  scrollWebuiTargetIntoView(target, { block: "center" });
  target.classList.add(TURN_NAVIGATOR_FLASH_CLASS);
  setTimeout(() => target.classList.remove(TURN_NAVIGATOR_FLASH_CLASS), flashMs);
}

function firstTurnSummaryLine(text: string): string {
  const line = text.split("\n").find((candidate) => candidate.trim().length > 0) ?? "";
  return line.length > 120 ? `${line.slice(0, 119)}…` : line;
}

function turnUserQuery(turns: readonly ReplyTurn[], fromIndex: number, step: 1 | -1): string | undefined {
  for (let index = fromIndex; index >= 0 && index < turns.length; index += step) {
    const turn = turns[index];
    if (turn?.role === "user") return turn.userText;
  }
  return undefined;
}

/** The hover preview for one navigator tick: numbered among assistant turns. */
export function projectTurnNavigatorPreview(input: {
  readonly turnId: string;
  readonly turns: readonly ReplyTurn[];
}): TurnNavigatorPreview | null {
  const assistantTurns = input.turns.filter((turn) => turn.role === "assistant");
  const tickIndex = assistantTurns.findIndex((turn) => turn.id === input.turnId);
  if (tickIndex < 0) return null;
  const turn = assistantTurns[tickIndex]!;
  const turnIndex = input.turns.indexOf(turn);
  const answer = turn.role === "assistant" ? turn.answers.find((entry) => entry.text.trim().length > 0) : undefined;
  const time = formatWebuiMessageTimestamp(turn.timestamp);
  const previousQuery = turnIndex > 0 ? turnUserQuery(input.turns, turnIndex - 1, -1) : undefined;
  const nextQuery = turnIndex >= 0 && turnIndex < input.turns.length - 1 ? turnUserQuery(input.turns, turnIndex + 1, 1) : undefined;
  return {
    title: `第 ${tickIndex + 1} 轮`,
    ...(time ? { time } : {}),
    ...(previousQuery ? { previousQuery } : {}),
    ...(nextQuery ? { nextQuery } : {}),
    ...(answer ? { response: firstTurnSummaryLine(answer.text) } : {}),
  };
}

export interface WebuiReplyTranscriptProps {
  readonly sessionId: string;
  readonly initialMessages?: WebuiClientMessagePage;
  readonly transcriptCommands?: WebuiTranscriptCommands;
  readonly compactionRunning?: boolean;
  readonly compactionOutput?: string;
  readonly workspaceDir?: string;
  readonly workspaceFileUrl?: (input: { readonly workspaceDir: string; readonly path: string }) => string;
  readonly onOpenFile?: (input: { readonly sessionId: string; readonly workspaceDir: string; readonly reference: MarkdownFileReference }) => void;
  readonly onOpenTurnReview?: (command: Extract<WorkspacePanelCommand, { type: "open-turn-review" }>) => void;
  readonly onOpenPlanFile?: (input: { readonly sessionId: string; readonly path: string; readonly content: string }) => void;
  readonly answerPlanBuild?: (request: WebuiQuestionnaireRequest) => Promise<void>;
}

const EMPTY_TRANSCRIPT_PAGE: WebuiClientMessagePage = {};

function WebuiReplyTranscriptView({
  sessionId,
  initialMessages,
  transcriptCommands,
  compactionRunning = false,
  compactionOutput,
  answerPlanBuild,
  workspaceDir,
  workspaceFileUrl,
  onOpenFile,
  onOpenTurnReview,
  onOpenPlanFile,
}: WebuiReplyTranscriptProps): ReactElement {
  const historyOwner = useWebuiTranscriptHistoryOwner();
  const settlementOwner = useWebuiTranscriptSettlementOwner();
  const transcriptState = useWebuiSessionTranscript(sessionId);
  const hasCanonicalPage = transcriptState.page.messages !== undefined;
  const visiblePage = hasCanonicalPage ? transcriptState.page : initialMessages ?? transcriptState.page ?? EMPTY_TRANSCRIPT_PAGE;
  const loading = hasCanonicalPage ? transcriptState.loading : initialMessages ? false : transcriptState.loading;
  const error = transcriptState.error;
  useWebuiToastError(error === undefined ? undefined : `Unable to load messages: ${error}`);
  const transcriptRef = useRef<HTMLElement | null>(null);
  const stream = useWebuiSessionStream(sessionId);
  const reply = useWebuiSessionReply(sessionId);
  const pendingQuestionnaire = useWebuiSessionQuestionnaire(sessionId);
  const planReview = isWebuiPlanReviewRequest(pendingQuestionnaire) ? pendingQuestionnaire : undefined;
  const planAnchorMessageId = planReview?.tool?.messageId;
  useEffect(() => {
    if (initialMessages) historyOwner?.seed(sessionId, initialMessages);
    void historyOwner?.loadPage(sessionId);
  }, [historyOwner, initialMessages, sessionId]);
  const shownSurfaces = useMemo<ShownReplySurfaces>(() => new Set(), [sessionId]);
  // Restoring a session can mount an already streaming snapshot.
  const mountedSession = useRef<string | undefined>(undefined);
  useEffect(() => {
    mountedSession.current = sessionId;
  }, [sessionId]);
  const revealSettled = mountedSession.current !== sessionId || stream.messageSource === "history" ||
    reply.commit?.settleImmediately === true;
  const layout = useMemo(
    () => projectReplyLayout({
      sessionId,
      visiblePage,
      records: reply.records,
      ...(transcriptState.retainedMessages ? { retainedMessages: transcriptState.retainedMessages } : {}),
      ...(transcriptState.queueSends ? { queueSends: transcriptState.queueSends } : {}),
      phase: stream.phase,
      ...(stream.messageSource ? { messageSource: stream.messageSource } : {}),
      ...(stream.processingStartedAtMs !== undefined ? { processingStartedAtMs: stream.processingStartedAtMs } : {}),
      loading,
      ...(error ? { error } : {}),
      ...(revealSettled ? { revealSettled: true } : {}),
    }),
    [error, loading, reply.records, revealSettled, sessionId, stream.messageSource, stream.phase, stream.processingStartedAtMs, transcriptState.queueSends, transcriptState.retainedMessages, visiblePage],
  );
  const { turns, turnLive, showEmptyState, showThinking, showAfterQuery, liveByTurnId } = layout;
  const compactionSummary = compactionOutput?.replace(/\s*\r?\n\s*/gu, " · ").trim();
  const { releaseAutoFollow } = useWebuiTranscriptScroll({ transcriptRef, sessionId, turnLive });
  const [hoveredTurnId, setHoveredTurnId] = useState<string>();
  const navigatorPreview = useMemo(
    () => hoveredTurnId ? projectTurnNavigatorPreview({ turnId: hoveredTurnId, turns }) : null,
    [hoveredTurnId, turns],
  );
  const navigatorTurns = useMemo(
    () => turns.filter((turn) => turn.role === "assistant").map((turn, index) => ({
      id: turn.id,
      state: index === turns.filter((entry) => entry.role === "assistant").length - 1 && stream.phase === "streaming" ? "running" as const : index === 0 ? "active" as const : "default" as const,
    })),
    [stream.phase, turns],
  );
  const activateNavigatorTick = (turnId: string) => {
    const anchor = transcriptRef.current?.querySelector<HTMLElement>(turnNavigatorAnchorSelector(turnId));
    if (!anchor) return;
    releaseAutoFollow();
    revealTurnNavigatorAnchor(anchor);
  };
  const loadOlder = visiblePage.hasMore && visiblePage.nextCursor
    ? () => {
        if (loading) return;
        const requestedCursor = visiblePage.nextCursor;
        if (!requestedCursor) return;
        releaseAutoFollow();
        const viewport = transcriptViewport(transcriptRef.current);
        const previousScrollTop = viewport?.scrollTop;
        void historyOwner?.loadOlder(sessionId, requestedCursor).then((outcome) => {
          requestAnimationFrame(() => {
            if (outcome.status === "applied" && historyOwner.isCurrentPage(outcome.page) &&
              transcriptRef.current?.dataset.webuiTranscript === sessionId && viewport?.isConnected && previousScrollTop !== undefined) {
              viewport.scrollTop = previousScrollTop;
            }
          });
        });
      }
    : undefined;
  const buildFileUrl = workspaceFileUrl && workspaceDir ? (path: string) => workspaceFileUrl({ workspaceDir, path }) : undefined;
  const renderPlanAnchorAfterTurn = (turn: ReplyTurn): ReactNode => {
    if (turn.role !== "assistant" || planAnchorMessageId === undefined || !turn.messageIds.includes(planAnchorMessageId)) return null;
    return (
      <div key={`${turn.id}-plan`} className="webui-plan-inline" data-testid="plan-inline-anchor">
        {planReview ? <WebuiTranscriptPlanDelivery sessionId={sessionId} request={planReview} answerPlanBuild={answerPlanBuild} onOpenPlanFile={onOpenPlanFile} /> : null}
      </div>
    );
  };
  // Keep recovery with the last answer, even if a queued user row follows.
  const syncHost = transcriptState.synchronization?.phase === "failed"
    ? turns.findLast((turn) => turn.role === "assistant") ?? turns.at(-1)
    : undefined;
  const synchronizationFailure = transcriptState.synchronization?.phase === "failed" ? (
    <WebuiInline gap="small" data-webui-transcript-sync="failed" data-webui-sync-turn={syncHost?.id} className="w-full">
      <FeedbackLiveRegion className="text-text_default_secondary text-caption-base leading-line_height_16">回复内容已保留，历史记录尚未同步。</FeedbackLiveRegion>
      <WebuiButton variant="plain" size="regular" onClick={() => settlementOwner?.retry(sessionId)}>重试同步</WebuiButton>
    </WebuiInline>
  ) : undefined;
  return (
    <MarkdownWorkspaceFileUrlProvider build={buildFileUrl}>
      <section
        ref={transcriptRef}
        aria-label="Transcript"
        data-webui-transcript={sessionId}
        data-webui-transcript-synchronization={transcriptState.synchronization?.phase}
        data-webui-transcript-empty={showEmptyState ? "true" : undefined}
        className="message-container-viewport scrollbar-hide webui-session-transcript-scroll relative flex w-full flex-col"
        data-webui-session-transcript-scroll="true"
      >
        <WebuiStack gap="small" className="message-list w-full" data-webui-message-list="true">
          {!turnLive && loading && turns.length === 0 ? <ChatSkeleton /> : null}
          {showEmptyState ? <FeedbackEmpty className="webui-transcript-empty-state" title="当前会话暂无消息" testId="transcript-empty-state" /> : null}
          {loadOlder ? (
            <WebuiInline align="stretch" justify="center" className="w-full py-1">
              <WebuiButton variant="grouped" size="pill" onClick={loadOlder} disabled={loading} aria-label={loading ? "正在加载更早消息" : "加载更早消息"}>
                <IconChevronUp aria-hidden="true" className="size-4 flex-none" size={16} stroke={1.7} />
                <span>{loading ? "正在加载…" : "加载更早消息"}</span>
              </WebuiButton>
            </WebuiInline>
          ) : null}
          <ReplyTranscript
            turns={turns}
            workspaceDir={workspaceDir}
            onOpenFile={onOpenFile}
            onOpenTurnReview={onOpenTurnReview}
            transcriptCommands={transcriptCommands}
            renderTurnAfter={(turn) => (
              <>
                {renderPlanAnchorAfterTurn(turn)}
                {turn === syncHost ? synchronizationFailure : null}
              </>
            )}
            liveByTurnId={liveByTurnId}
            shownSurfaces={shownSurfaces}
          />
          {!syncHost ? synchronizationFailure : null}
          {showAfterQuery ? <ReplyAfterQueryStreamingPlaceholder /> : null}
          {showThinking ? (
            <div className="webui-session-stream-status" data-webui-live-thinking="true">
              <ReplyActivityIndicator showLabel labelOverride="思考中…" />
            </div>
          ) : null}
          {compactionRunning ? (
            <div className="mt-2 w-full min-w-0 text-text_default_secondary text-[13px] leading-line_height_20" data-webui-command-running="true">
              <FeedbackBusy label="正在压缩会话…" />
            </div>
          ) : compactionSummary ? (
            <div className="mt-2 w-full min-w-0" data-webui-compaction-result="true">
              <div role="separator" aria-orientation="horizontal" className="mb-2 h-px w-full bg-border_default" />
              <p className="w-full truncate text-text_default_secondary text-size_12 leading-line_height_16" data-webui-command-output="true" title={compactionSummary}>{compactionSummary}</p>
            </div>
          ) : null}
        </WebuiStack>
        <TurnNavigator
          turns={navigatorTurns}
          preview={navigatorPreview}
          onTickHover={(turnId) => setHoveredTurnId(turnId)}
          onTickLeave={(turnId) => setHoveredTurnId((current) => (current === turnId ? undefined : current))}
          onTickActivate={(turnId) => activateNavigatorTick(turnId)}
        />
      </section>
    </MarkdownWorkspaceFileUrlProvider>
  );
}

/** The session transcript container: history, live stream and queued sends. */
export const WebuiReplyTranscript = memo(WebuiReplyTranscriptView);
