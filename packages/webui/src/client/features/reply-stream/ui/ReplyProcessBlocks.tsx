import { memo, useLayoutEffect, useId, useRef, useState, type ReactElement, type ReactNode } from "react";
import { ReplyStreamMarkdown, ReplyRevealText, type ShownReplySurfaces } from "./ReplyStreamMarkdown.js";
import { followThinkingContent } from "../../transcript/bindings/use-transcript-scroll.public.js";
import { IconBrowser, IconBrain, IconCode, IconFile, IconHammer, IconHexagon, IconListCheck, IconMusic, IconPhoto, IconRobot, IconSearch, IconSquares, IconTarget, IconTerminal2, IconVideo, IconWorld } from "@tabler/icons-react";
import {
  WebuiIconChevronDown,
  WebuiIconDiffFile,
  WebuiIconDiffSummary,
} from "../../../shell/icons.js";
import { WebuiButton } from "../../../ui/button.js";
import { WebuiStack } from "../../../ui/layout-primitives.js";
import { WebuiDisclosure, WebuiMotionSlot } from "../../../ui/page.js";
import { MarkdownDocument } from "../../markdown/ui/MarkdownDocument.public.js";
import { clearMarkdownRevealMarker } from "../../markdown/contracts/markdown.js";
import {
  isWebuiEditTool,
  toolCallInputText,
  toolCallName,
  toolCallIconCategory,
  toolCallLabel,
  toolCallResultText,
  toolCallErrorText,
  toolCallStatus,
  toolCallStatusLabel,
  toolCallResourcePath,
  webuiActivitySummary,
  webuiEditFileStat,
  type WebuiToolIcon,
} from "../projection/tool-blocks.js";
import {
  isPtcOuterCall,
  ptcErrorText,
  ptcRunCodeTitle,
} from "../projection/ptc-blocks.js";

function ReplyToolRowView({
  tool,
  index,
  shownSurfaces,
  active,
  settled,
  revealPrefix,
}: {
  readonly tool: Record<string, unknown>;
  readonly index: number;
  readonly shownSurfaces?: ShownReplySurfaces;
  readonly active?: boolean;
  readonly settled?: boolean;
  readonly revealPrefix?: string;
}): ReactElement {
  const input = toolCallInputText(tool);
  const ptcOuter = isPtcOuterCall(tool);
  const ptcError = ptcOuter ? ptcErrorText(tool) : undefined;
  const error = toolCallErrorText(tool) ?? ptcError;
  const result = ptcOuter && error ? undefined : toolCallResultText(tool);
  const label = ptcRunCodeTitle(tool) ?? toolCallLabel(tool);
  const status = toolCallStatus(tool);
  const statusLabel = status === "completed" ? undefined : toolCallStatusLabel(status);
  const resourcePath = toolCallResourcePath(tool);
  const disclosureId = useId();
  const [expanded, setExpanded] = useState(false);
  const pathSegments = resourcePath?.replaceAll("\\", "/").split("/").filter(Boolean) ?? [];
  const resourceLabel = pathSegments[pathSegments.length - 1] ?? resourcePath;
  const revealKey = (part: string) => `${revealPrefix ?? String(index)}:${part}`;
  const revealActive = active === true && settled !== true;
  return (
    <div
      key={`tool-call-${toolCallName(tool)}-${index}`}
      className="webui-tool-row"
      data-webui-tool-call={toolCallName(tool)}
      data-webui-tool-status={status}
      onAnimationEnd={clearMarkdownRevealMarker}
    >
      <WebuiButton
        variant="plain"
        size="regular"
        className="webui-tool-row-summary"
        aria-expanded={expanded}
        aria-controls={disclosureId}
        onClick={() => setExpanded((value) => !value)}
      >
        <span className={`webui-tool-icon webui-tool-icon--${toolCallIconCategory(tool)}`} aria-hidden="true">
          <ReplyToolIcon category={toolCallIconCategory(tool)} />
        </span>
        <span className="webui-tool-label">
          <ReplyRevealText shownSurfaces={shownSurfaces} textKey={revealKey("label")} text={`${label}${statusLabel ? ` · ${statusLabel}` : ""}`} active={revealActive} />
        </span>
        {resourcePath ? <span className="webui-tool-resource-path" title={resourcePath}>{resourceLabel}</span> : null}
        {!resourcePath ? (
          <WebuiMotionSlot kind="disclosure-transform" rotation={expanded ? 180 : 0}>
            <WebuiIconChevronDown className="webui-tool-chevron" />
          </WebuiMotionSlot>
        ) : null}
      </WebuiButton>
      <WebuiDisclosure id={disclosureId} open={expanded} className="webui-tool-row-disclosure" mountOnOpen>
        {status === "running" && !input && !result && !error ? (
          <ReplyToolDetailShell title={label}>
            <div className="webui-tool-detail-running">运行中…</div>
          </ReplyToolDetailShell>
        ) : input || result || error ? (
          <ReplyToolDetailShell title={label}>
            {input !== undefined ? <ReplyToolDetailSection label="输入" value={formatToolInputForDisplay(input)} shownSurfaces={shownSurfaces} active={revealActive} textKey={revealKey("input")} /> : null}
            {result !== undefined ? <ReplyToolDetailSection label="结果" value={result} shownSurfaces={shownSurfaces} active={revealActive} textKey={revealKey("result")} /> : null}
            {error !== undefined ? <ReplyToolDetailSection label="错误" value={error} error shownSurfaces={shownSurfaces} active={revealActive} textKey={revealKey("error")} /> : status === "error" ? <ReplyToolDetailSection label="错误" value="执行失败" error /> : null}
          </ReplyToolDetailShell>
        ) : null}
      </WebuiDisclosure>
    </div>
  );
}

const ReplyToolRow = memo(ReplyToolRowView);

function ReplyToolDetailShell({
  title,
  children,
}: {
  readonly title: string;
  readonly children: ReactNode;
}): ReactElement {
  return (
    <div className="webui-tool-detail" data-webui-tool-result="true" onAnimationEnd={clearMarkdownRevealMarker}>
      <div className="webui-tool-detail-surface">
        <WebuiStack gap="small" className="webui-tool-detail-body">
          <div className="webui-tool-detail-title">{title}</div>
          <div className="webui-tool-detail-divider" aria-hidden="true" />
          <WebuiStack gap="small" className="webui-tool-detail-content">{children}</WebuiStack>
        </WebuiStack>
      </div>
    </div>
  );
}

function formatToolInputForDisplay(value: string): string {
  try {
    const parsed: unknown = JSON.parse(value);
    if (parsed !== null && typeof parsed === "object") {
      return JSON.stringify(parsed, null, 2) ?? value;
    }
  } catch {
    // Non-JSON inputs such as shell commands remain unchanged.
  }
  return value;
}

function ReplyToolDetailSectionView({
  label,
  value,
  error = false,
  shownSurfaces,
  active,
  textKey,
}: {
  readonly label: string;
  readonly value: string;
  readonly error?: boolean;
  readonly shownSurfaces?: ShownReplySurfaces;
  readonly active?: boolean;
  readonly textKey?: string;
}): ReactElement {
  return (
    <WebuiStack as="section" gap="small" className="webui-tool-detail-section">
      <div className={error ? "webui-tool-detail-label is-error" : "webui-tool-detail-label"}>{label}</div>
      <pre>{shownSurfaces && active && textKey ? <ReplyRevealText shownSurfaces={shownSurfaces} textKey={textKey} text={value.length > 2000 ? `${value.slice(0, 2000)}...` : value} active settledOnMount /> : value.length > 2000 ? `${value.slice(0, 2000)}...` : value}</pre>
    </WebuiStack>
  );
}

const ReplyToolDetailSection = memo(ReplyToolDetailSectionView);

function ReplyToolIcon({ category }: { readonly category: WebuiToolIcon }): ReactElement {
  const icons = {
    command: IconTerminal2, file: IconFile, code: IconCode, search: IconSearch,
    web: IconWorld, browser: IconBrowser, logo: IconHexagon, memory: IconBrain,
    image: IconPhoto, video: IconVideo, music: IconMusic, tool: IconHammer,
    task: IconListCheck, bot: IconRobot, goal: IconTarget, thinking: IconBrain,
    combine: IconSquares,
  } as const;
  const Glyph = icons[category];
  return <Glyph aria-hidden="true" size={20} stroke={1.55} />;
}

interface ReplyToolResultsProps {
  readonly tools: readonly Record<string, unknown>[];
  readonly authoritativeDiffAvailable?: boolean;
  readonly showEditToolRows?: boolean;
  readonly shownSurfaces?: ShownReplySurfaces;
  readonly active?: boolean;
  readonly settled?: boolean;
  readonly revealPrefix?: string;
}

// Streaming rebuilds the projected tool arrays every frame, but each tool item
// keeps its object identity unless its call changed. Compare the list element
// by element so an answer append does not re-render completed tool rows.
function sameToolList(
  previous: readonly Record<string, unknown>[],
  next: readonly Record<string, unknown>[],
): boolean {
  if (previous === next) return true;
  if (previous.length !== next.length) return false;
  for (let index = 0; index < previous.length; index += 1) {
    if (previous[index] !== next[index]) return false;
  }
  return true;
}

/** Tool rows remain the fallback only when the runtime diff facade is absent. */
function ReplyToolResultsView({
  tools,
  authoritativeDiffAvailable = false,
  showEditToolRows = false,
  shownSurfaces,
  active,
  settled,
  revealPrefix,
}: ReplyToolResultsProps): ReactElement | null {
  const [expanded, setExpanded] = useState(false);
  const statsDisclosureId = useId();
  const edits = tools.filter(isWebuiEditTool);
  const others = tools.filter((tool) => !isWebuiEditTool(tool));
  const renderRows = (rows: readonly Record<string, unknown>[]) =>
    rows.map((tool, index) => (
      <ReplyToolRow
        key={`tool-call-${toolCallName(tool)}-${index}`}
        tool={tool}
        index={index}
        shownSurfaces={shownSurfaces}
        active={active}
        settled={settled}
        revealPrefix={`${revealPrefix ?? "tools"}:${index}`}
      />
    ));
  if (edits.length === 0) {
    return (
      <WebuiStack gap="small" className="webui-tool-list" data-webui-tool-list="true">
        {renderRows(tools)}
      </WebuiStack>
    );
  }
  if (authoritativeDiffAvailable) {
    return (
      <WebuiStack gap="small" className="webui-tool-list" data-webui-tool-list="true">
        {renderRows(showEditToolRows ? tools : others)}
      </WebuiStack>
    );
  }
  const stats = edits.map(webuiEditFileStat);
  const totalAdded = stats.reduce((sum, stat) => sum + stat.added, 0);
  const totalDeleted = stats.reduce((sum, stat) => sum + stat.deleted, 0);
  const shown = stats.slice(0, 3);
  const remaining = stats.slice(3);
  const renderStat = (stat: (typeof stats)[number], index: number): ReactElement => (
    <li className="webui-diff-file" key={`${stat.name ?? "file"}-${index}`}>
      <span className="webui-diff-file-icon" data-testid="turn-diff-file-icon"><WebuiIconDiffFile fileName={stat.name ?? undefined} /></span>
      <span className="webui-diff-file-name">{stat.name ?? "文件"}</span>
      {stat.added > 0 || stat.deleted > 0 ? (
        <span className="webui-diff-file-stats">
          {stat.added > 0 ? <span className="webui-diff-add">{`+${stat.added}`}</span> : null}
          {stat.deleted > 0 ? <span className="webui-diff-del">{`-${stat.deleted}`}</span> : null}
        </span>
      ) : null}
    </li>
  );
  return (
    <div className="webui-diff-card" data-webui-diff-card="true">
      <WebuiMotionSlot kind="feedback">
      <div className="webui-diff-header">
        <div className="webui-diff-summary">
          <span className="webui-diff-icon" aria-hidden="true"><WebuiIconDiffSummary /></span>
          <span className="webui-diff-header-content">
            <span className="webui-diff-header-title" data-webui-diff-title="true">
              {`已编辑 ${edits.length} 个文件`}
            </span>
            {totalAdded > 0 || totalDeleted > 0 ? (
              <span className="webui-diff-header-stats">
                {totalAdded > 0 ? (
                  <span className="webui-diff-add">{`+${totalAdded}`}</span>
                ) : null}
                {totalDeleted > 0 ? (
                  <span className="webui-diff-del">{`-${totalDeleted}`}</span>
                ) : null}
              </span>
            ) : null}
          </span>
        </div>
      </div>
      </WebuiMotionSlot>
      <ul className="webui-diff-files">{shown.map(renderStat)}</ul>
      <WebuiDisclosure id={statsDisclosureId} open={expanded} className="webui-diff-expanded-files" mountOnOpen>
        <ul className="webui-diff-files webui-diff-files-expanded">{remaining.map(renderStat)}</ul>
      </WebuiDisclosure>
      {stats.length > 3 ? (
        <WebuiButton
          variant="plain"
          size="regular"
          className="webui-diff-expand"
          data-webui-diff-expand="true"
          aria-expanded={expanded}
          aria-controls={statsDisclosureId}
          onClick={() => setExpanded((value) => !value)}
        >
          {expanded ? "收起" : `展开其余 ${stats.length - 3} 个`}
        </WebuiButton>
      ) : null}
      {others.length > 0 ? (
        <WebuiStack gap="small" className="webui-tool-list" data-webui-tool-list="true">
          {renderRows(others)}
        </WebuiStack>
      ) : null}
    </div>
  );
}

export const ReplyToolResults = memo(ReplyToolResultsView, (previous, next) =>
  sameToolList(previous.tools, next.tools) &&
  previous.authoritativeDiffAvailable === next.authoritativeDiffAvailable &&
  previous.showEditToolRows === next.showEditToolRows &&
  previous.shownSurfaces === next.shownSurfaces &&
  previous.active === next.active &&
  previous.settled === next.settled &&
  previous.revealPrefix === next.revealPrefix,
);

export type ReplyActivityGroupItem =
  | { readonly type: "thinking"; readonly text: string; readonly durationMs?: number }
  | { readonly type: "tool"; readonly tool: Record<string, unknown> };

interface ReplyActivityGroupProps {
  readonly tools: readonly Record<string, unknown>[];
  readonly authoritativeDiffAvailable?: boolean;
  readonly activityItems?: readonly ReplyActivityGroupItem[];
  readonly initiallyExpanded?: boolean;
  readonly shownSurfaces?: ShownReplySurfaces;
  readonly active?: boolean;
  readonly settled?: boolean;
  readonly revealPrefix?: string;
}

function sameActivityItems(
  previous: readonly ReplyActivityGroupItem[] | undefined,
  next: readonly ReplyActivityGroupItem[] | undefined,
): boolean {
  if (previous === next) return true;
  if (!previous || !next || previous.length !== next.length) return false;
  for (let index = 0; index < previous.length; index += 1) {
    const left = previous[index];
    const right = next[index];
    if (!left || !right) {
      if (left !== right) return false;
      continue;
    }
    if (left.type !== right.type) return false;
    if (left.type === "thinking" && right.type === "thinking") {
      if (left.text !== right.text || left.durationMs !== right.durationMs) return false;
    } else if (left.type === "tool" && right.type === "tool") {
      if (left.tool !== right.tool) return false;
    }
  }
  return true;
}

/** Activity group: a 16px activity header and a timeline body. */
function ReplyActivityGroupView({
  tools,
  authoritativeDiffAvailable = false,
  activityItems,
  initiallyExpanded = false,
  shownSurfaces,
  active,
  settled,
  revealPrefix,
}: ReplyActivityGroupProps): ReactElement | null {
  const toolActive = tools.some((tool) => {
    const status = toolCallStatus(tool);
    return status === "pending" || status === "running";
  });
  const [readerChoice, setReaderChoice] = useState<boolean | undefined>(undefined);
  const open = readerChoice ?? (toolActive || initiallyExpanded);
  const disclosureId = useId();
  if (tools.length === 0) return null;
  const thinkingCount = activityItems?.filter((item) => item.type === "thinking").length ?? 0;
  const summary = [
    ...(thinkingCount > 0 ? [`思考 ${thinkingCount} 次`] : []),
    webuiActivitySummary(tools),
  ].join("，");
  const categories = [...new Set(tools.map(toolCallIconCategory))];
  const iconCategory = categories.length > 1 ? "combine" : categories[0] ?? "tool";
  const detailItems: ReactElement[] = [];
  if (activityItems) {
    for (let index = 0; index < activityItems.length; index += 1) {
      const item = activityItems[index];
      if (!item) continue;
      if (item.type === "thinking") {
        detailItems.push(<ReplyThinkingBlock key={`thinking-${index}`} text={item.text} durationMs={item.durationMs} shownSurfaces={shownSurfaces} active={active} settled={settled} revealKey={`${revealPrefix ?? "group"}:${index}:thinking`} />);
        continue;
      }
      const groupStart = index;
      const groupedTools: Record<string, unknown>[] = [item.tool];
      while (activityItems[index + 1]?.type === "tool") {
        index += 1;
        const next = activityItems[index];
        if (next?.type === "tool") groupedTools.push(next.tool);
      }
      detailItems.push(<ReplyToolResults key={`tools-${groupStart}`} tools={groupedTools} authoritativeDiffAvailable={authoritativeDiffAvailable} showEditToolRows shownSurfaces={shownSurfaces} active={active} settled={settled} revealPrefix={`${revealPrefix ?? "group"}:${groupStart}`} />);
    }
  }
  return (
    <section
      className="activity-group"
      data-testid="activity-group"
      data-active={toolActive ? "true" : undefined}
    >
      <WebuiButton
        variant="plain"
        size="regular"
        className={`activity-group-header${open ? " is-open" : ""}`}
        aria-expanded={open}
        aria-controls={disclosureId}
        onClick={() => setReaderChoice(!open)}
      >
        <span className="activity-group-icon" data-webui-activity-icon-category={iconCategory} aria-hidden="true"><ReplyToolIcon category={iconCategory} /></span>
        <span className="activity-group-summary">{summary}</span>
        <WebuiMotionSlot kind="disclosure-transform" rotation={open ? 90 : 0}>
          <WebuiIconChevronDown className="activity-group-chevron" />
        </WebuiMotionSlot>
      </WebuiButton>
      <WebuiDisclosure id={disclosureId} open={open} className="activity-group-disclosure" mountOnOpen>
        <div className="activity-group-body">
          <span className="timeline-spine" aria-hidden="true" />
          <div className="activity-group-items">
            {activityItems ? detailItems : <ReplyToolResults tools={tools} authoritativeDiffAvailable={authoritativeDiffAvailable} showEditToolRows shownSurfaces={shownSurfaces} active={active} settled={settled} revealPrefix={revealPrefix} />}
          </div>
        </div>
      </WebuiDisclosure>
    </section>
  );
}

export const ReplyActivityGroup = memo(ReplyActivityGroupView, (previous, next) =>
  sameToolList(previous.tools, next.tools) &&
  previous.authoritativeDiffAvailable === next.authoritativeDiffAvailable &&
  sameActivityItems(previous.activityItems, next.activityItems) &&
  previous.initiallyExpanded === next.initiallyExpanded &&
  previous.shownSurfaces === next.shownSurfaces &&
  previous.active === next.active &&
  previous.settled === next.settled &&
  previous.revealPrefix === next.revealPrefix,
);

function ReplyThinkingBlockView({
  text,
  durationMs,
  summaryLabel = "思考过程",
  shownSurfaces,
  active,
  settled,
  revealKey,
}: {
  readonly text: string;
  readonly durationMs?: number;
  readonly summaryLabel?: string;
  readonly shownSurfaces?: ShownReplySurfaces;
  readonly active?: boolean;
  readonly settled?: boolean;
  readonly revealKey?: string;
}): ReactElement | null {
  const [open, setOpen] = useState(true);
  const disclosureId = useId();
  const viewport = useRef<HTMLDivElement>(null);
  const content = useRef<HTMLDivElement>(null);
  const hasText = Boolean(text.trim());
  useLayoutEffect(() => {
    if (!active || !viewport.current || !content.current) return;
    return followThinkingContent(viewport.current, content.current);
  }, [active, hasText]);
  if (!hasText) return null;
  return (
    <section className="webui-thinking-block" data-webui-thinking-block="true">
      <WebuiButton
        variant="plain"
        size="regular"
        className="webui-tool-row-summary"
        aria-expanded={open}
        aria-controls={disclosureId}
        onClick={() => setOpen((value) => !value)}
      >
        <span className="webui-tool-icon webui-tool-icon--thinking" aria-hidden="true"><ReplyToolIcon category="thinking" /></span>
        <span className="webui-tool-label">{summaryLabel}</span>
        {!active && durationMs !== undefined && durationMs > 0 ? (
          <span className="webui-thinking-elapsed">{Math.max(1, Math.floor(durationMs / 1000))}s</span>
        ) : null}
        <WebuiMotionSlot kind="disclosure-transform" rotation={open ? 180 : 0}>
          <WebuiIconChevronDown className="webui-tool-chevron" />
        </WebuiMotionSlot>
      </WebuiButton>
      <WebuiDisclosure id={disclosureId} open={open} className="webui-tool-row-disclosure">
        <div
          ref={viewport}
          className="webui-thinking-detail-content scrollbar-hide"
          data-webui-thinking-scroll={active ? "live" : "history"}
          role="region"
          aria-label={summaryLabel}
          tabIndex={0}
        >
          <div ref={content} className="webui-thinking-detail">
            {shownSurfaces && active && revealKey
              ? <ReplyStreamMarkdown source={text} streamKey={revealKey} active settled={settled === true} shownSurfaces={shownSurfaces} />
              : <MarkdownDocument source={text} />}
          </div>
        </div>
      </WebuiDisclosure>
    </section>
  );
}

export const ReplyThinkingBlock = memo(ReplyThinkingBlockView);
