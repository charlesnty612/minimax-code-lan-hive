// Static assistant body for a settled reply. It composes the process summary,
// the single markdown answer renderer, diff card, and attachments. Completed
// turns only: no streaming flags, live activity row, or reveal scheduling.

import { memo, useEffect, useState, type ReactElement } from "react";
import { WebuiAgentAvatar } from "../../../ui/agent-avatar.js";
import { WebuiIconAlertTriangle } from "../../../shell/icons.js";
import { WebuiStack } from "../../../ui/layout-primitives.js";
import type { WebuiTurnDiffView } from "../../../../shared/contracts/session.js";
import { MarkdownDocument } from "../../markdown/ui/MarkdownDocument.public.js";
import type { MarkdownFileReference } from "../../markdown/contracts/file-reference.js";
import { webuiActivitySummary } from "../projection/tool-blocks.js";
import type { ReplyAssistantTurn, ReplyProcessPart, ReplyProcessSegment } from "../contracts/reply-model.js";
import type { ReplyTurnLive } from "../contracts/reply-stream.js";
import { ReplyStreamMarkdown, type ReplyRevealAllocator } from "./ReplyStreamMarkdown.js";
import { ReplyActivityIndicator } from "./ReplyActivityIndicator.public.js";
import { WebuiDiffCard } from "../../transcript/ui/DiffCard.public.js";
import { MessageAttachments } from "../../transcript/ui/MessageAttachments.public.js";
import { useWebuiTurnReviewAvailable } from "../../review/bindings/use-turn-review.public.js";
import {
  ReplyActivityGroup,
  ReplyThinkingBlock,
  type ReplyActivityGroupItem,
} from "./ReplyProcessBlocks.js";
import {
  ReplyAgentJoinedGroup,
  ReplyDeliveredAssets,
  ReplyTurnProcess,
} from "./ReplyProcessSummary.js";

interface ReplyActivityEntry {
  readonly messageId: string;
  readonly part: ReplyProcessPart;
}

interface RenderedReplyActivityRow {
  readonly messageId: string;
  readonly element: ReactElement;
}

function renderProcessParts(
  entries: readonly ReplyActivityEntry[],
  authoritativeDiffAvailable: boolean,
  processExpanded: boolean,
  onOpenFile: ((reference: MarkdownFileReference) => void) | undefined,
  workspaceDir: string | undefined,
  collapsedVisiblePart: ReplyProcessPart | undefined,
  collapseNestedThinking: boolean,
  live: ReplyTurnLive | undefined,
  allocator: ReplyRevealAllocator | undefined,
): RenderedReplyActivityRow[] {
  const active = live?.streaming === true;
  const settled = live?.revealFinalized === true;
  const renderAnswer = (text: string, key: string): ReactElement => allocator && active
    ? <ReplyStreamMarkdown source={text} streamKey={key} active settled={settled} allocator={allocator} workspaceDir={workspaceDir} onOpenFile={onOpenFile} />
    : <MarkdownDocument source={text} onOpenFile={onOpenFile} workspaceDir={workspaceDir} />;
  const rows: RenderedReplyActivityRow[] = [];
  for (let index = 0; index < entries.length; index += 1) {
    const entry = entries[index];
    if (!entry) continue;
    const { messageId, part } = entry;
    if (part.type === "text" && !processExpanded && part === collapsedVisiblePart) continue;
    if (part.type === "asset_list" && !processExpanded) continue;
    if (part.type === "tool" || part.type === "thinking") {
      const activityItems: ReplyActivityGroupItem[] = [];
      let cursor = index;
      while (cursor < entries.length) {
        const next = entries[cursor]?.part;
        if (next?.type === "thinking") {
          const thoughtTexts = [next.text];
          let durationMs = next.durationMs;
          cursor += 1;
          while (entries[cursor]?.part.type === "thinking") {
            const thought = entries[cursor]?.part;
            if (thought?.type === "thinking") {
              thoughtTexts.push(thought.text);
              durationMs ??= thought.durationMs;
            }
            cursor += 1;
          }
          activityItems.push({ type: "thinking", text: thoughtTexts.join("\n\n"), ...(durationMs !== undefined ? { durationMs } : {}) });
          continue;
        }
        if (next?.type === "tool") {
          activityItems.push({ type: "tool", tool: next.tool });
          cursor += 1;
          continue;
        }
        break;
      }
      const tools = activityItems.flatMap((item) => item.type === "tool" ? [item.tool] : []);
      const thoughts = activityItems.filter((item): item is Extract<ReplyActivityGroupItem, { type: "thinking" }> => item.type === "thinking");
      if (tools.length > 0 && thoughts.length > 0) {
        rows.push({ messageId, element: <ReplyActivityGroup key={`${messageId}-activity-${index}`} tools={tools} activityItems={activityItems} authoritativeDiffAvailable={authoritativeDiffAvailable} initiallyExpanded allocator={allocator} active={active} settled={settled} streaming={live?.streaming} processingStartedAtMs={live?.processingStartedAtMs} revealPrefix={`${messageId}:${index}`} /> });
      } else if (tools.length > 0) {
        rows.push({ messageId, element: <ReplyActivityGroup key={`${messageId}-tools-${index}`} tools={tools} authoritativeDiffAvailable={authoritativeDiffAvailable} allocator={allocator} active={active} settled={settled} streaming={live?.streaming} processingStartedAtMs={live?.processingStartedAtMs} revealPrefix={`${messageId}:${index}`} /> });
      } else {
        thoughts.forEach((thought, thoughtIndex) => rows.push({ messageId, element: <ReplyThinkingBlock key={`${messageId}-thinking-${index}-${thoughtIndex}`} text={thought.text} durationMs={thought.durationMs} summaryLabel="思考 1 次" showDetailHeading initiallyExpanded={!collapseNestedThinking} allocator={allocator} active={active} settled={settled} streaming={live?.streaming} processingStartedAtMs={live?.processingStartedAtMs} showStreamingStatus={false} revealKey={`${messageId}:${index}:${thoughtIndex}:thinking`} /> }));
      }
      index = cursor - 1;
    } else if (part.type === "text") {
      rows.push({ messageId, element: <div className="webui-assistant-answer" key={`${messageId}-ordered-text-${index}`} data-webui-message-kind="assistant">{renderAnswer(part.text, `${messageId}:${index}:answer`)}</div> });
    } else if (part.type === "cognitive" || part.type === "compaction") {
      rows.push({ messageId, element: <ReplyThinkingBlock key={`${messageId}-${part.type}-${index}`} text={part.text} summaryLabel={part.type === "compaction" ? "上下文整理" : "思考过程"} showDetailHeading={part.type !== "compaction"} initiallyExpanded={part.type === "cognitive"} /> });
    } else if (part.type === "delegation") {
      rows.push({ messageId, element: <div className="webui-agent-delegation" key={`${messageId}-delegation-${index}`} data-webui-agent-activity="delegation"><span className="webui-agent-delegation-summary"><WebuiAgentAvatar agentName={String(part.message.fromAgent ?? "Agent")} size="tiny" /><span className="webui-agent-activity-title">{`${String(part.message.fromAgent ?? "Agent")} 发给 ${String(part.message.toAgent ?? "Agent")}`}</span></span>{typeof part.message.content === "string" ? <MarkdownDocument source={part.message.content} onOpenFile={onOpenFile} workspaceDir={workspaceDir} /> : null}</div> });
    } else if (part.type === "agent_joined") {
      const agents: Record<string, unknown>[] = [];
      while (entries[index]?.part.type === "agent_joined") {
        const joined = entries[index]?.part;
        if (joined?.type === "agent_joined") agents.push(joined.agent);
        index += 1;
      }
      index -= 1;
      rows.push({ messageId, element: <ReplyAgentJoinedGroup key={`${messageId}-joined-${index}`} agents={agents} /> });
    } else if (part.type === "runtime_warning") {
      rows.push({ messageId, element: <div className="webui-runtime-warning" key={`${messageId}-runtime-warning-${index}`} data-webui-runtime-warning="true" role="note"><span className="webui-runtime-warning-title"><WebuiIconAlertTriangle className="webui-runtime-warning-icon" /><span>{part.title}</span>{part.meta ? <span className="webui-runtime-warning-meta">{part.meta}</span> : null}</span><MarkdownDocument source={part.text} onOpenFile={onOpenFile} workspaceDir={workspaceDir} /></div> });
    } else {
      rows.push({ messageId, element: <ReplyDeliveredAssets key={`${messageId}-assets-${index}`} assets={part.assets} workspaceDir={workspaceDir} onOpenFile={onOpenFile} /> });
    }
  }
  return rows;
}

function ReplyAssistantBodyView({
  turn,
  displayAnswers,
  workspaceDir,
  onOpenFile,
  onOpenTurnReview,
  live,
  allocator,
}: {
  readonly turn: ReplyAssistantTurn;
  readonly displayAnswers: readonly string[];
  readonly workspaceDir?: string;
  readonly onOpenFile?: (reference: MarkdownFileReference) => void;
  readonly onOpenTurnReview?: (view: WebuiTurnDiffView, selectedPath?: string) => void;
  readonly live?: ReplyTurnLive;
  readonly allocator?: ReplyRevealAllocator;
}): ReactElement {
  const liveActive = live?.streaming === true;
  const liveSettled = live?.revealFinalized === true;
  const messageId = turn.messageId;
  const segments: readonly ReplyProcessSegment[] = turn.processSegments.length
    ? turn.processSegments
    : [
        {
          messageId,
          ...(turn.thinking ? { thinking: turn.thinking } : {}),
          ...(turn.thinkingDurationMs !== undefined ? { thinkingDurationMs: turn.thinkingDurationMs } : {}),
          ...(turn.tools?.length ? { tools: turn.tools } : {}),
        },
      ];
  const processTextParts = segments.flatMap((segment) =>
    (segment.parts ?? []).filter(
      (part): part is Extract<ReplyProcessPart, { type: "text" }> => part.type === "text",
    ),
  );
  const primaryAnswerPart = processTextParts[processTextParts.length - 1];
  const orderedProcessEntries: ReplyActivityEntry[] = segments.flatMap((segment) => {
    if (segment.parts?.length) return segment.parts.map((part) => ({ messageId: segment.messageId, part }));
    return [
      ...(segment.thinking?.trim()
        ? [{ messageId: segment.messageId, part: { type: "thinking", text: segment.thinking, ...(segment.thinkingDurationMs !== undefined ? { durationMs: segment.thinkingDurationMs } : {}) } satisfies ReplyProcessPart }]
        : []),
      ...(segment.tools ?? []).map((tool) => ({ messageId: segment.messageId, part: { type: "tool", tool } satisfies ReplyProcessPart })),
    ];
  });
  const deliveredEntries = orderedProcessEntries.flatMap((entry) => entry.part.type === "asset_list"
    ? [{ messageId: entry.messageId, assets: entry.part.assets }]
    : []);
  const processSummaryParts = [
    ...(() => {
      const count = orderedProcessEntries.filter((entry) => entry.part.type === "thinking").length;
      return count > 0 ? [`思考 ${count} 次`] : [];
    })(),
    ...(() => {
      const toolsInProcess = orderedProcessEntries.flatMap((entry) => entry.part.type === "tool" ? [entry.part.tool] : []);
      return toolsInProcess.length > 0 ? [webuiActivitySummary(toolsInProcess)] : [];
    })(),
  ];
  const hasExpandableProcessContent = Boolean(
    turn.thinking?.trim() ||
    turn.tools?.length ||
    turn.processSegments.some((segment) => segment.parts?.length),
  );
  const activityEntryCount = orderedProcessEntries.filter((entry) => entry.part.type !== "text").length;
  const hasMergedActivity = activityEntryCount > 1;
  const hasRuntimeWarning = orderedProcessEntries.some((entry) => entry.part.type === "runtime_warning");
  const expandProcessByDefault = hasMergedActivity || hasRuntimeWarning || orderedProcessEntries.filter((entry) => entry.part.type === "thinking").length === 1;
  const hasProcessDuration =
    typeof turn.totalRequestDurationMs === "number" ||
    typeof turn.wallClockDurationMs === "number";
  const authoritativeDiffAvailable = useWebuiTurnReviewAvailable();
  const renderProcessContent = (processExpanded: boolean) => {
    const renderedRows = renderProcessParts(
      orderedProcessEntries,
      authoritativeDiffAvailable,
      processExpanded,
      onOpenFile,
      workspaceDir,
      primaryAnswerPart,
      hasMergedActivity,
      live,
      allocator,
    );
    return (
      <WebuiStack gap="large" className="activity-group-content webui-turn-process-segments">
        {segments.map((segment, index) => <div key={`${segment.messageId}-${index}`} className="webui-turn-process-segment">
          {renderedRows.filter((row) => row.messageId === segment.messageId).map((row) => row.element)}
        </div>)}
      </WebuiStack>
    );
  };
  const renderAnswer = (text: string, key: string): ReactElement => allocator && liveActive
    ? <ReplyStreamMarkdown source={text} streamKey={key} active settled={liveSettled} allocator={allocator} workspaceDir={workspaceDir} onOpenFile={onOpenFile} />
    : <MarkdownDocument source={text} onOpenFile={onOpenFile} workspaceDir={workspaceDir} />;
  const hasThinkingText = orderedProcessEntries.some((entry) => entry.part.type === "thinking" && entry.part.text.trim().length > 0);
  const reasoningActive = liveActive && hasThinkingText;
  const programRunning = live?.ptcProgramRunning === true;
  const showLiveActivity = (reasoningActive || programRunning) && live !== undefined;
  return (
    <WebuiStack
      gap="roomy"
      className="webui-assistant-body text-sm"
      data-webui-assistant-body={messageId}
    >
      {showLiveActivity ? (
        <ReplyTurnLiveActivity
          reasoningActive={reasoningActive}
          programRunning={programRunning}
          processingStartedAtMs={live.processingStartedAtMs}
        />
      ) : null}
      {hasExpandableProcessContent || hasProcessDuration ? (
        <ReplyTurnProcess
          tokenCount={
            typeof turn.totalOutputTokens === "number"
              ? turn.totalOutputTokens
              : displayAnswers.reduce((sum, answer) => sum + answer.length, 0)
          }
          requestDurationMs={turn.totalRequestDurationMs}
          wallClockDurationMs={turn.wallClockDurationMs}
          hasExpandableContent={hasExpandableProcessContent}
          summaryPrefix={processSummaryParts.join("，")}
          forceExpanded={turn.processForceExpanded}
          initiallyExpanded={expandProcessByDefault}
          active={liveActive}
          startedAtMs={live?.processingStartedAtMs}
          interrupted={live?.interrupted === true}
          children={renderProcessContent}
          collapsedContent={(expanded) => !expanded && (primaryAnswerPart || deliveredEntries.length > 0)
            ? <WebuiStack gap="roomy">
                {primaryAnswerPart ? <div className="mt-2 webui-assistant-answer" data-webui-message-kind="assistant">{renderAnswer(primaryAnswerPart.text, `${messageId}:answer`)}</div> : null}
                {deliveredEntries.map((entry, index) => <ReplyDeliveredAssets key={`${entry.messageId}-delivered-${index}`} assets={entry.assets} workspaceDir={workspaceDir} onOpenFile={onOpenFile} />)}
              </WebuiStack>
            : null}
        />
      ) : null}
      {primaryAnswerPart && !hasExpandableProcessContent ? (
        <div className="webui-assistant-answer" data-webui-message-kind="assistant">
          {renderAnswer(primaryAnswerPart.text, `${messageId}:answer`)}
        </div>
      ) : processTextParts.length > 0 ? null : displayAnswers.map((answer, index) => (
        <div
          key={`${messageId}-answer-${index}`}
          className="webui-assistant-answer"
          data-webui-message-kind="assistant"
        >
          {renderAnswer(answer, `${messageId}:answer-${index}`)}
        </div>
      ))}
      <WebuiDiffCard
        sessionId={turn.sessionId}
        workspaceDir={workspaceDir}
        assistantMessageId={turn.initialDiff?.sourceMessageId ?? messageId}
        turnId={turn.turnId}
        changeSetId={turn.initialDiff?.changeSetId}
        initialView={turn.initialDiff}
        onReview={onOpenTurnReview}
      />
      {turn.attachments?.length ? (
        <MessageAttachments attachments={turn.attachments} />
      ) : null}
    </WebuiStack>
  );
}

function areReplyAssistantBodyPropsEqual(
  previous: Parameters<typeof ReplyAssistantBodyView>[0],
  next: Parameters<typeof ReplyAssistantBodyView>[0],
): boolean {
  if (previous.turn !== next.turn || previous.displayAnswers !== next.displayAnswers ||
    previous.workspaceDir !== next.workspaceDir || previous.onOpenFile !== next.onOpenFile ||
    previous.onOpenTurnReview !== next.onOpenTurnReview || previous.allocator !== next.allocator) return false;
  const previousLive = previous.live;
  const nextLive = next.live;
  if (previousLive === nextLive) return true;
  if (!previousLive || !nextLive) return false;
  return previousLive.streaming === nextLive.streaming &&
    previousLive.processingStartedAtMs === nextLive.processingStartedAtMs &&
    previousLive.ptcProgramRunning === nextLive.ptcProgramRunning &&
    previousLive.interrupted === nextLive.interrupted &&
    previousLive.revealFinalized === nextLive.revealFinalized;
}

/** Assistant body for one reply turn, memoized per immutable turn model. */
export const ReplyAssistantBody = memo(ReplyAssistantBodyView, areReplyAssistantBodyPropsEqual);

function ReplyTurnLiveActivity({ reasoningActive, programRunning, processingStartedAtMs }: {
  readonly reasoningActive: boolean;
  readonly programRunning: boolean;
  readonly processingStartedAtMs?: number;
}): ReactElement {
  const [, forceTick] = useState(0);
  useEffect(() => {
    if (!reasoningActive) return undefined;
    const timer = setInterval(() => forceTick((value) => value + 1), 1000);
    return () => clearInterval(timer);
  }, [reasoningActive]);
  const seconds = reasoningActive && typeof processingStartedAtMs === "number"
    ? Math.max(0, Math.floor((Date.now() - processingStartedAtMs) / 1000))
    : undefined;
  return (
    <div
      className="webui-turn-live-activity"
      data-webui-thinking-live-status={reasoningActive ? "true" : undefined}
      data-webui-ptc-program-running={programRunning ? "true" : undefined}
    >
      <ReplyActivityIndicator />
      <span className="webui-turn-live-activity-copy">
        <span className="webui-turn-live-activity-primary">{programRunning ? "运行代码 · 运行中" : "推理中..."}</span>
        {programRunning && reasoningActive ? <span className="webui-turn-live-activity-secondary">推理中...</span> : null}
        {typeof seconds === "number" && seconds >= 1 ? <span className="webui-thinking-elapsed">{seconds}s</span> : null}
      </span>
    </div>
  );
}
