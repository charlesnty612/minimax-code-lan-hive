import { memo, useMemo, type ReactElement } from "react";
import { WebuiStack } from "../../../ui/layout-primitives.js";
import type { WebuiTurnDiffView } from "../../../../shared/contracts/session.js";
import { MarkdownDocument } from "../../markdown/ui/MarkdownDocument.public.js";
import type { MarkdownFileReference } from "../../markdown/contracts/file-reference.js";
import { webuiActivitySummary } from "../projection/tool-blocks.js";
import type { ReplyAssistantTurn, ReplyDeliveredAsset, ReplyProcessPart, ReplyProcessSegment } from "../contracts/reply-model.js";
import type { ReplyTurnLive } from "../contracts/reply-stream.js";
import { ReplyStreamMarkdown, type ShownReplySurfaces } from "./ReplyStreamMarkdown.js";
import { ReplyActivityIndicator } from "./ReplyActivityIndicator.public.js";
import { WebuiDiffCard } from "../../transcript/ui/DiffCard.public.js";
import { MessageAttachments } from "../../transcript/ui/MessageAttachments.public.js";
import { useWebuiTurnReviewAvailable } from "../../review/bindings/use-turn-review.public.js";
import {
  ReplyActivityGroup,
  ReplyAgentJoinedGroup,
  ReplyDelegationRow,
  ReplyRuntimeWarningRow,
  ReplyThinkingBlock,
  type ReplyActivityGroupItem,
  type ResolveActivityResource,
} from "./ReplyProcessBlocks.js";
import {
  ReplyDeliveredAssets,
  ReplyTurnProcess,
} from "./ReplyProcessSummary.js";

interface ReplyActivityEntry {
  readonly messageId: string;
  readonly part: ReplyProcessPart;
  readonly partIdBase: string;
}

interface RenderedReplyActivityRow {
  readonly messageId: string;
  readonly element: ReactElement;
}

function rawPartId(part: ReplyProcessPart): string | undefined {
  const value = (part as ReplyProcessPart & { readonly partId?: unknown }).partId;
  return typeof value === "string" && value.trim() ? value.trim() : undefined;
}

function projectOrderedEntries(segments: readonly ReplyProcessSegment[]): ReplyActivityEntry[] {
  const entries: ReplyActivityEntry[] = [];
  const ordinals = new Map<string, number>();
  const push = (messageId: string, part: ReplyProcessPart): void => {
    const ordinal = ordinals.get(messageId) ?? 0;
    ordinals.set(messageId, ordinal + 1);
    entries.push({ messageId, part, partIdBase: rawPartId(part) ?? `part-${ordinal}` });
  };
  for (const segment of segments) {
    if (segment.parts?.length) {
      for (const part of segment.parts) push(segment.messageId, part);
      continue;
    }
    if (segment.thinking?.trim()) {
      push(segment.messageId, {
        type: "thinking",
        text: segment.thinking,
        ...(segment.thinkingDurationMs !== undefined ? { durationMs: segment.thinkingDurationMs } : {}),
      });
    }
    for (const tool of segment.tools ?? []) {
      push(segment.messageId, { type: "tool", tool });
    }
  }
  return entries;
}

function renderProcessParts(
  entries: readonly ReplyActivityEntry[],
  authoritativeDiffAvailable: boolean,
  processExpanded: boolean,
  onOpenFile: ((reference: MarkdownFileReference) => void) | undefined,
  workspaceDir: string | undefined,
  renderAnswer: (text: string, key: string) => ReactElement,
  renderAssets: (assets: readonly ReplyDeliveredAsset[], messageId: string, keyBase: string) => ReactElement,
  collapsedVisiblePart: ReplyProcessPart | undefined,
  live: ReplyTurnLive | undefined,
  shownSurfaces: ShownReplySurfaces | undefined,
  resolveActivityResource: ResolveActivityResource | undefined,
  resourceContext: { readonly sessionId: string; readonly workspaceDir: string },
): RenderedReplyActivityRow[] {
  const active = live?.streaming === true;
  const settled = live?.revealFinalized === true;
  const rows: RenderedReplyActivityRow[] = [];
  const groupOrdinals = new Map<string, number>();
  const thinkingRunsByMessage = new Map<string, number>();
  const lastTypeByMessage = new Map<string, string>();
  for (const entry of entries) {
    if (entry.part.type === "thinking" && lastTypeByMessage.get(entry.messageId) !== "thinking") {
      thinkingRunsByMessage.set(entry.messageId, (thinkingRunsByMessage.get(entry.messageId) ?? 0) + 1);
    }
    lastTypeByMessage.set(entry.messageId, entry.part.type);
  }
  for (let index = 0; index < entries.length; index += 1) {
    const entry = entries[index];
    if (!entry) continue;
    const { messageId, part, partIdBase } = entry;
    if (part.type === "text" && !processExpanded && part === collapsedVisiblePart) continue;
    if (part.type === "asset_list" && !processExpanded) continue;
    if (part.type === "tool" || part.type === "thinking") {
      const activityItems: ReplyActivityGroupItem[] = [];
      let cursor = index;
      while (cursor < entries.length) {
        const next = entries[cursor];
        if (!next) break;
        if (next.part.type === "thinking") {
          const thoughtTexts = [next.part.text];
          let durationMs = next.part.durationMs;
          const first = next;
          cursor += 1;
          while (entries[cursor]?.part.type === "thinking") {
            const thought = entries[cursor]?.part;
            if (thought?.type === "thinking") {
              thoughtTexts.push(thought.text);
              durationMs ??= thought.durationMs;
            }
            cursor += 1;
          }
          activityItems.push({
            type: "thinking",
            text: thoughtTexts.join("\n\n"),
            ...(durationMs !== undefined ? { durationMs } : {}),
            identity: `${first.messageId}:${first.partIdBase}`,
          });
          continue;
        }
        if (next.part.type === "tool") {
          activityItems.push({
            type: "tool",
            tool: next.part.tool,
            fallbackId: next.partIdBase,
            messageId: next.messageId,
          });
          cursor += 1;
          continue;
        }
        break;
      }
      const tools = activityItems.flatMap((item) => item.type === "tool" ? [item.tool] : []);
      const thoughts = activityItems.filter((item): item is Extract<ReplyActivityGroupItem, { type: "thinking" }> => item.type === "thinking");
      const groupStart = entries[index]!;
      if (tools.length > 0) {
        const groupOrdinal = groupOrdinals.get(groupStart.messageId) ?? 0;
        groupOrdinals.set(groupStart.messageId, groupOrdinal + 1);
        const groupKey = `${groupStart.messageId}:activity-group:${groupOrdinal}`;
        rows.push({
          messageId,
          element: (
            <ReplyActivityGroup
              key={groupKey}
              activityItems={activityItems}
              authoritativeDiffAvailable={authoritativeDiffAvailable}
              initiallyExpanded={thoughts.length > 0}
              fallbackThinkingCount={thinkingRunsByMessage.get(groupStart.messageId) ?? 0}
              shownSurfaces={shownSurfaces}
              active={active}
              settled={settled}
              messageId={groupStart.messageId}
              resolveActivityResource={resolveActivityResource}
              resourceContext={resourceContext}
            />
          ),
        });
      } else {
        thoughts.forEach((thought) => {
          const identity = thought.identity ?? `${messageId}:${partIdBase}:thinking`;
          rows.push({
            messageId,
            element: (
              <ReplyThinkingBlock
                key={`${identity}:thinking`}
                text={thought.text}
                durationMs={thought.durationMs}
                shownSurfaces={shownSurfaces}
                active={active}
                settled={settled}
                revealKey={`${identity}:thinking`}
              />
            ),
          });
        });
      }
      index = cursor - 1;
    } else if (part.type === "text") {
      rows.push({
        messageId,
        element: (
          <div className="webui-assistant-answer" key={`${messageId}:${partIdBase}:answer-row`} data-webui-message-kind="assistant">
            {renderAnswer(part.text, `${messageId}:${partIdBase}:answer`)}
          </div>
        ),
      });
    } else if (part.type === "cognitive" || part.type === "compaction") {
      rows.push({
        messageId,
        element: (
          <ReplyThinkingBlock
            key={`${messageId}:${partIdBase}:${part.type}`}
            text={part.text}
            summaryLabel={part.type === "compaction" ? "上下文整理" : "思考过程"}
            revealKey={`${messageId}:${partIdBase}:${part.type}`}
          />
        ),
      });
    } else if (part.type === "delegation") {
      rows.push({
        messageId,
        element: (
          <ReplyDelegationRow
            key={`${messageId}:${partIdBase}:delegation`}
            message={part.message}
            onOpenFile={onOpenFile}
            workspaceDir={workspaceDir}
          />
        ),
      });
    } else if (part.type === "agent_joined") {
      const agents: Record<string, unknown>[] = [];
      const first = entries[index]!;
      while (entries[index]?.part.type === "agent_joined") {
        const joined = entries[index]?.part;
        if (joined?.type === "agent_joined") agents.push(joined.agent);
        index += 1;
      }
      index -= 1;
      rows.push({
        messageId,
        element: (
          <ReplyAgentJoinedGroup
            key={`${first.messageId}:${first.partIdBase}:joined`}
            agents={agents}
            resolveActivityResource={resolveActivityResource}
            resourceContext={resourceContext}
          />
        ),
      });
    } else if (part.type === "runtime_warning") {
      rows.push({
        messageId,
        element: (
          <ReplyRuntimeWarningRow
            key={`${messageId}:${partIdBase}:warning`}
            title={part.title}
            meta={part.meta}
            text={part.text}
            onOpenFile={onOpenFile}
            workspaceDir={workspaceDir}
          />
        ),
      });
    } else {
      rows.push({
        messageId,
        element: renderAssets(part.assets, messageId, partIdBase),
      });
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
  shownSurfaces,
  sessionId,
  resolveActivityResource,
}: {
  readonly turn: ReplyAssistantTurn;
  readonly displayAnswers: readonly string[];
  readonly workspaceDir?: string;
  readonly onOpenFile?: (reference: MarkdownFileReference) => void;
  readonly onOpenTurnReview?: (view: WebuiTurnDiffView, selectedPath?: string) => void;
  readonly live?: ReplyTurnLive;
  readonly shownSurfaces?: ShownReplySurfaces;
  readonly sessionId?: string;
  readonly resolveActivityResource?: ResolveActivityResource;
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
  const orderedProcessEntries = projectOrderedEntries(segments);
  const answerIndex = orderedProcessEntries.findLastIndex((entry) => entry.part.type === "text");
  const primaryAnswerEntry = orderedProcessEntries[answerIndex];
  const primaryAnswerPart = primaryAnswerEntry?.part.type === "text" ? primaryAnswerEntry.part : undefined;
  const primaryAnswerKey = primaryAnswerEntry
    ? `${primaryAnswerEntry.messageId}:${primaryAnswerEntry.partIdBase}:answer`
    : `${messageId}:answer`;
  const resourceContext = useMemo(() => ({
    sessionId: sessionId ?? turn.sessionId ?? "",
    workspaceDir: workspaceDir ?? "",
  }), [sessionId, turn.sessionId, workspaceDir]);
  const renderAssets = (assets: readonly ReplyDeliveredAsset[], assetsMessageId: string, keyBase: string): ReactElement => {
    const surfaceKey = `${assetsMessageId}:${keyBase}:assets`;
    return <ReplyDeliveredAssets key={surfaceKey} surfaceKey={surfaceKey}
      assets={assets} workspaceDir={workspaceDir}
      onOpenFile={onOpenFile} active={liveActive && !liveSettled} shownSurfaces={shownSurfaces} />;
  };
  const deliveredEntries = orderedProcessEntries.flatMap((entry) =>
    entry.part.type === "asset_list" ? [renderAssets(entry.part.assets, entry.messageId, entry.partIdBase)] : []);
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
      renderAnswer,
      renderAssets,
      primaryAnswerPart,
      live,
      shownSurfaces,
      resolveActivityResource,
      resourceContext,
    );
    return (
      <WebuiStack gap="large" className="activity-group-content webui-turn-process-segments">
        {segments.map((segment, index) => <div key={`${segment.messageId}-${index}`} className="webui-turn-process-segment">
          {renderedRows.filter((row) => row.messageId === segment.messageId).map((row) => row.element)}
        </div>)}
      </WebuiStack>
    );
  };
  const renderAnswer = (text: string, key: string): ReactElement => shownSurfaces && liveActive
    ? <ReplyStreamMarkdown source={text} streamKey={key} active settled={liveSettled} shownSurfaces={shownSurfaces} workspaceDir={workspaceDir} onOpenFile={onOpenFile} />
    : <MarkdownDocument source={text} onOpenFile={onOpenFile} workspaceDir={workspaceDir} />;
  const hasThinkingText = orderedProcessEntries.some((entry) => entry.part.type === "thinking" && entry.part.text.trim().length > 0);
  const reasoningActive = liveActive && hasThinkingText;
  const programRunning = live?.ptcProgramRunning === true;
  return (
    <WebuiStack
      gap="roomy"
      className="webui-assistant-body text-sm"
      data-webui-assistant-body={messageId}
    >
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
          children={renderProcessContent}
          collapsedContent={(expanded) => !expanded && (primaryAnswerPart || deliveredEntries.length > 0)
            ? <WebuiStack gap="roomy">
                {primaryAnswerPart ? <div className="mt-2 webui-assistant-answer" data-webui-message-kind="assistant">{renderAnswer(primaryAnswerPart.text, primaryAnswerKey)}</div> : null}
                {deliveredEntries}
              </WebuiStack>
            : null}
        />
      ) : null}
      {primaryAnswerPart ? null : displayAnswers.map((answer, index) => (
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
      {reasoningActive || programRunning ? (
        <div
          className="webui-turn-live-activity"
          data-webui-thinking-live-status={reasoningActive ? "true" : undefined}
          data-webui-ptc-program-running={programRunning ? "true" : undefined}
        >
          <ReplyActivityIndicator />
          <span className="webui-turn-live-activity-copy">推理中...</span>
        </div>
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
    previous.onOpenTurnReview !== next.onOpenTurnReview || previous.shownSurfaces !== next.shownSurfaces ||
    previous.sessionId !== next.sessionId || previous.resolveActivityResource !== next.resolveActivityResource) return false;
  const previousLive = previous.live;
  const nextLive = next.live;
  if (previousLive === nextLive) return true;
  if (!previousLive || !nextLive) return false;
  return previousLive.streaming === nextLive.streaming &&
    previousLive.processingStartedAtMs === nextLive.processingStartedAtMs &&
    previousLive.ptcProgramRunning === nextLive.ptcProgramRunning &&
    previousLive.revealFinalized === nextLive.revealFinalized;
}

/** Assistant body for one reply turn, memoized per immutable turn model. */
export const ReplyAssistantBody = memo(ReplyAssistantBodyView, areReplyAssistantBodyPropsEqual);
