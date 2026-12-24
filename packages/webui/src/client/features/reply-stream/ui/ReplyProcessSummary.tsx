// Static process summary for a settled reply: the process disclosure shell,
// delivered asset list, and agent-joined group. Completed-turn only: no live
// ticking, interruption context, or streaming transition.

import { useEffect, useId, useRef, useState, type ReactElement, type ReactNode } from "react";
import { WebuiAgentAvatar } from "../../../ui/agent-avatar.js";
import { WebuiButton } from "../../../ui/button.js";
import { WebuiInline, WebuiStack } from "../../../ui/layout-primitives.js";
import { WebuiDisclosure, WebuiMotionSlot } from "../../../ui/page.js";
import { WebuiIconChevronDown, WebuiIconFileForName } from "../../../shell/icons.js";
import { basenamePath } from "../../../projection/common/paths.js";
import { parseMarkdownFileReference } from "../../markdown/contracts/file-reference.js";
import type { MarkdownFileReference } from "../../markdown/contracts/file-reference.js";
import { MarkdownFileMedia } from "../../markdown/ui/MarkdownDocument.public.js";
import type { ReplyDeliveredAsset } from "../contracts/reply-model.js";

export function ReplyDeliveredAssets({ assets, workspaceDir, onOpenFile }: {
  readonly assets: readonly ReplyDeliveredAsset[];
  readonly workspaceDir?: string;
  readonly onOpenFile?: (reference: MarkdownFileReference) => void;
}): ReactElement | null {
  if (assets.length === 0) return null;
  return <WebuiStack as="ul" gap="small" className="webui-delivered-assets" data-testid="delivered-assets-list">{assets.map((asset, index) => {
    const src = typeof asset.src === "string" ? asset.src : "";
    const name = String(asset.name ?? (basenamePath(src) || "文件"));
    const caption = typeof asset.caption === "string" && asset.caption !== name ? asset.caption : undefined;
    const reference = src ? parseMarkdownFileReference(src, workspaceDir) : undefined;
    const label = <WebuiInline as="span" inline gap="tight"><span className="webui-delivered-asset-icon" aria-hidden="true"><WebuiIconFileForName fileName={src} /></span><span>{name}</span></WebuiInline>;
    return <li key={`${src}-${index}`} className="webui-delivered-asset" data-deleted={asset.deleted === true ? "true" : undefined}>{reference && onOpenFile ? <a className="webui-message-file-link" href={reference.path} title={reference.path} data-webui-file-reference={reference.path} onClick={(event) => { event.preventDefault(); onOpenFile(reference); }}>{label}</a> : <span>{label}</span>}{caption ? <span className="webui-delivered-asset-caption"> — {caption}</span> : null}{asset.deleted === true ? <span className="webui-delivered-asset-deleted">已删除</span> : null}{reference ? <MarkdownFileMedia path={reference.path} /> : null}</li>;
  })}</WebuiStack>;
}

export function ReplyAgentJoinedGroup({
  agents,
}: {
  readonly agents: readonly Record<string, unknown>[];
}): ReactElement | null {
  const [expanded, setExpanded] = useState(false);
  const disclosureId = useId();
  if (agents.length === 0) return null;
  return (
    <section className="webui-agent-joined-group" data-webui-agent-activity="agent-joined-group">
      <WebuiButton
        variant="plain"
        size="regular"
        className="webui-agent-joined-toggle"
        aria-expanded={expanded}
        aria-controls={disclosureId}
        aria-label="分配任务"
        onClick={() => setExpanded((value) => !value)}
      >
        <span>分配任务</span>
        <WebuiMotionSlot kind="disclosure-transform" rotation={expanded ? 0 : -90}>
          <WebuiIconChevronDown className="webui-agent-joined-chevron" aria-hidden="true" />
        </WebuiMotionSlot>
      </WebuiButton>
      <WebuiDisclosure id={disclosureId} open={expanded} className="webui-agent-joined-disclosure" mountOnOpen>
        <div className="webui-agent-joined-list" data-testid="agent-task-list">
          {agents.map((agent, index) => {
            const name = String(agent.agentName ?? agent.name ?? "Agent");
            const title = String(agent.title ?? name);
            return (
              <div
                className="webui-agent-joined-row"
                key={String(agent.sessionId ?? `${name}-${index}`)}
                data-testid="agent-task-row"
                data-webui-agent-task-session={typeof agent.sessionId === "string" ? agent.sessionId : undefined}
              >
                <WebuiAgentAvatar agent={agent} size="compact" />
                <span className="webui-agent-joined-name">@{name}</span>
                <span className="webui-agent-joined-title">{title}</span>
              </div>
            );
          })}
        </div>
      </WebuiDisclosure>
    </section>
  );
}

/** Completed-turn process disclosure: the old process header without live state. */
export function ReplyTurnProcess({
  tokenCount,
  requestDurationMs,
  wallClockDurationMs,
  children,
  collapsedContent,
  hasExpandableContent = true,
  forceExpanded = false,
  initiallyExpanded = false,
  summaryPrefix,
  active = false,
  startedAtMs,
  interrupted = false,
}: {
  readonly tokenCount?: number;
  readonly requestDurationMs?: number;
  readonly wallClockDurationMs?: number;
  readonly children: ReactElement | ((expanded: boolean) => ReactElement);
  readonly collapsedContent?: (expanded: boolean) => ReactNode;
  readonly hasExpandableContent?: boolean;
  readonly forceExpanded?: boolean;
  readonly initiallyExpanded?: boolean;
  readonly summaryPrefix?: string;
  readonly active?: boolean;
  readonly startedAtMs?: number;
  readonly interrupted?: boolean;
}): ReactElement {
  const [expanded, setExpanded] = useState(initiallyExpanded);
  const [readerChoice, setReaderChoice] = useState<boolean | undefined>(undefined);
  const disclosureId = useId();
  const wasActive = useRef(active);
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    if (wasActive.current && !active) {
      const collapse = () => { setExpanded(false); setReaderChoice(undefined); };
      if (interrupted) collapse();
      else timer = setTimeout(collapse, 250);
    }
    wasActive.current = active;
    return () => { if (timer !== undefined) clearTimeout(timer); };
  }, [active, interrupted]);
  const [, forceTick] = useState(0);
  useEffect(() => {
    if (!active) return undefined;
    const timer = setInterval(() => forceTick((value) => value + 1), 1000);
    return () => clearInterval(timer);
  }, [active]);
  const canToggle = hasExpandableContent && !forceExpanded;
  const contentExpanded = forceExpanded || (readerChoice ?? (active || expanded));
  const seconds =
    typeof startedAtMs === "number"
      ? Math.max(0, Math.floor(((active ? Date.now() : typeof requestDurationMs === "number" ? startedAtMs + requestDurationMs : startedAtMs) - startedAtMs) / 1000))
      : typeof requestDurationMs === "number"
        ? Math.floor(requestDurationMs / 1000)
        : typeof wallClockDurationMs === "number"
          ? Math.floor(wallClockDurationMs / 1000)
          : undefined;
  const durationLabel =
    typeof seconds === "number"
      ? seconds >= 60
        ? `${Math.floor(seconds / 60)} 分 ${seconds % 60} 秒`
        : `${seconds} 秒`
      : undefined;
  const outputRateLabel =
    !active &&
    typeof seconds === "number" &&
    seconds > 0 &&
    typeof tokenCount === "number" &&
    tokenCount > 0
      ? `${Math.round(tokenCount / seconds)} token/s`
      : undefined;
  const durationSummary = durationLabel ? `${active ? "已执行" : "共执行"} ${durationLabel}` : active ? "已执行 0 秒" : "共执行 0 秒";
  const summary = summaryPrefix ? `${summaryPrefix}，${durationSummary}` : durationSummary;
  return (
    <section className="pt-2" data-testid="turn-process-disclosure">
      <div className="flex min-w-0 flex-wrap items-center gap-x-2" data-testid="turn-process-summary">
        {canToggle ? (
          <WebuiButton
            variant="quiet-subtle"
            size="inline"
            className="group/turn-process flex items-center gap-1 px-0 py-1 text-left text-sm font-normal leading-5 tracking-normal"
            aria-expanded={contentExpanded}
            aria-controls={disclosureId}
            data-testid="turn-process-trigger"
            data-summary-text={summary}
            onClick={() => setReaderChoice(!contentExpanded)}
          >
            <span data-testid="turn-process-summary-text">{summary}</span>
            <WebuiMotionSlot kind="disclosure-transform" rotation={contentExpanded ? 90 : 0}>
              <span
                data-testid="turn-process-chevron"
                className="-ml-1 inline-flex h-4 w-4 shrink-0 items-center justify-center text-icon_interaction_tertiary_default group-hover/turn-process:text-icon_interaction_tertiary_hover"
              >
                <WebuiIconChevronDown className="size-4" />
              </span>
            </WebuiMotionSlot>
          </WebuiButton>
        ) : (
          <span
            className="text-activity-body-small flex items-center gap-2 py-1 text-center text-sm font-normal leading-5 tracking-normal text-text_label_tertiary_default"
            data-testid="turn-process-summary-text"
            data-summary-text={summary}
          >
            {summary}
          </span>
        )}
        {outputRateLabel ? (
          <span
            className="ml-auto text-text_default_tertiary text-size_12"
            data-testid="turn-output-rate"
          >
            <span className="sr-only">输出速度：</span>
            {outputRateLabel}
          </span>
        ) : null}
      </div>
      <div className="mt-2 border-b-[0.5px] border-border_default" data-testid="turn-process-separator" aria-hidden="true" />
      {hasExpandableContent ? (
        <WebuiDisclosure id={disclosureId} open={contentExpanded} className="mt-2" data-testid="turn-process-detail" mountOnOpen>
          <WebuiStack gap="roomy">
            {typeof children === "function" ? children(contentExpanded) : children}
          </WebuiStack>
        </WebuiDisclosure>
      ) : null}
      {collapsedContent?.(contentExpanded)}
    </section>
  );
}
