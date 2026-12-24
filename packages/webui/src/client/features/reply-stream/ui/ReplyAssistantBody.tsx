// Static assistant body for a settled reply. It composes the process summary,
// the single markdown answer renderer, diff card, and attachments. Completed
// turns only: no streaming flags, live activity row, or reveal scheduling.

import type { ReactElement } from "react";
import { WebuiAgentAvatar } from "../../../ui/agent-avatar.js";
import { WebuiIconAlertTriangle } from "../../../shell/icons.js";
import { WebuiStack } from "../../../ui/layout-primitives.js";
import type { WebuiTurnDiffView } from "../../../../shared/contracts/session.js";
import { MarkdownDocument } from "../../markdown/ui/MarkdownDocument.public.js";
import type { MarkdownFileReference } from "../../markdown/contracts/file-reference.js";
import { webuiActivitySummary } from "../projection/tool-blocks.js";
import type { ReplyAssistantTurn, ReplyProcessPart, ReplyProcessSegment } from "../contracts/reply-model.js";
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
  onOpenFile?: (reference: MarkdownFileReference) => void,
  workspaceDir?: string,
  collapsedVisiblePart?: ReplyProcessPart,
  collapseNestedThinking = false,
): RenderedReplyActivityRow[] {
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
        rows.push({ messageId, element: <ReplyActivityGroup key={`${messageId}-activity-${index}`} tools={tools} activityItems={activityItems} authoritativeDiffAvailable={authoritativeDiffAvailable} initiallyExpanded /> });
      } else if (tools.length > 0) {
        rows.push({ messageId, element: <ReplyActivityGroup key={`${messageId}-tools-${index}`} tools={tools} authoritativeDiffAvailable={authoritativeDiffAvailable} /> });
      } else {
        thoughts.forEach((thought, thoughtIndex) => rows.push({ messageId, element: <ReplyThinkingBlock key={`${messageId}-thinking-${index}-${thoughtIndex}`} text={thought.text} durationMs={thought.durationMs} summaryLabel="思考 1 次" showDetailHeading initiallyExpanded={!collapseNestedThinking} /> }));
      }
      index = cursor - 1;
    } else if (part.type === "text") {
      rows.push({ messageId, element: <div className="webui-assistant-answer" key={`${messageId}-ordered-text-${index}`} data-webui-message-kind="assistant"><MarkdownDocument source={part.text} onOpenFile={onOpenFile} workspaceDir={workspaceDir} /></div> });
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

export function ReplyAssistantBody({
  turn,
  displayAnswers,
  workspaceDir,
  onOpenFile,
  onOpenTurnReview,
}: {
  readonly turn: ReplyAssistantTurn;
  readonly displayAnswers: readonly string[];
  readonly workspaceDir?: string;
  readonly onOpenFile?: (reference: MarkdownFileReference) => void;
  readonly onOpenTurnReview?: (view: WebuiTurnDiffView, selectedPath?: string) => void;
}): ReactElement {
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
    );
    return (
      <WebuiStack gap="large" className="activity-group-content webui-turn-process-segments">
        {segments.map((segment, index) => <div key={`${segment.messageId}-${index}`} className="webui-turn-process-segment">
          {renderedRows.filter((row) => row.messageId === segment.messageId).map((row) => row.element)}
        </div>)}
      </WebuiStack>
    );
  };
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
          children={renderProcessContent}
          collapsedContent={(expanded) => !expanded && (primaryAnswerPart || deliveredEntries.length > 0)
            ? <WebuiStack gap="roomy">
                {primaryAnswerPart ? <div className="mt-2 webui-assistant-answer" data-webui-message-kind="assistant"><MarkdownDocument source={primaryAnswerPart.text} onOpenFile={onOpenFile} workspaceDir={workspaceDir} /></div> : null}
                {deliveredEntries.map((entry, index) => <ReplyDeliveredAssets key={`${entry.messageId}-delivered-${index}`} assets={entry.assets} workspaceDir={workspaceDir} onOpenFile={onOpenFile} />)}
              </WebuiStack>
            : null}
        />
      ) : null}
      {primaryAnswerPart && !hasExpandableProcessContent ? (
        <div className="webui-assistant-answer" data-webui-message-kind="assistant">
          <MarkdownDocument source={primaryAnswerPart.text} onOpenFile={onOpenFile} workspaceDir={workspaceDir} />
        </div>
      ) : processTextParts.length > 0 ? null : displayAnswers.map((answer, index) => (
        <div
          key={`${messageId}-answer-${index}`}
          className="webui-assistant-answer"
          data-webui-message-kind="assistant"
        >
          <MarkdownDocument source={answer} onOpenFile={onOpenFile} workspaceDir={workspaceDir} />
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
