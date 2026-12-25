import { memo, useId, useLayoutEffect, useMemo, useRef, useState, type ReactElement, type ReactNode } from "react";
import { ReplyStreamMarkdown, ReplyRevealText, type ShownReplySurfaces } from "./ReplyStreamMarkdown.js";
import { followThinkingContent } from "../../transcript/bindings/use-transcript-scroll.public.js";
import { IconBook, IconBrowser, IconBrain, IconCode, IconFile, IconHammer, IconHexagon, IconListCheck, IconMusic, IconPhoto, IconRobot, IconSearch, IconSquares, IconTarget, IconTerminal2, IconVideo, IconWorld } from "@tabler/icons-react";
import {
  WebuiIconAlertTriangle,
  WebuiIconChevronDown,
  WebuiIconDiffFile,
  WebuiIconDiffSummary,
} from "../../../shell/icons.js";
import { WebuiAgentAvatar } from "../../../ui/agent-avatar.js";
import { WebuiButton } from "../../../ui/button.js";
import { WebuiStack } from "../../../ui/layout-primitives.js";
import { WebuiDisclosure, WebuiMotionSlot } from "../../../ui/page.js";
import { MarkdownDocument } from "../../markdown/ui/MarkdownDocument.public.js";
import { clearMarkdownRevealMarker } from "../../markdown/contracts/markdown.js";
import {
  isWebuiEditTool,
  projectToolActivity,
  toolCallErrorText,
  toolCallInputText,
  toolCallResultText,
  toolCallStatusLabel,
  webuiActivitySummary,
  webuiEditFileStat,
  type ActivityResource,
  type ToolActivity,
  type WebuiToolIcon,
} from "../projection/tool-blocks.js";
import {
  isPtcOuterCall,
  ptcErrorText,
  ptcRunCodeTitle,
} from "../projection/ptc-blocks.js";

export type ResolveActivityResource = (
  resource: ActivityResource,
  context: { readonly sessionId: string; readonly workspaceDir: string },
) => (() => void) | undefined;

interface ActivityResourceContext {
  readonly sessionId: string;
  readonly workspaceDir: string;
}

function escapePathText(path: string): string {
  const segments = path.replaceAll("\\", "/").split("/").filter(Boolean);
  return segments[segments.length - 1] ?? path;
}

function resourceTitle(resource: ActivityResource): string {
  switch (resource.kind) {
    case "file":
    case "directory":
    case "diff":
      return resource.path;
    case "url":
      return resource.url;
    case "session":
      return resource.sessionId;
    case "skill":
      return resource.name;
    default:
      return resource.label;
  }
}

function resourceText(resource: ActivityResource): string {
  if (
    (resource.kind === "file" || resource.kind === "directory" || resource.kind === "diff") &&
    resource.label === resource.path
  ) {
    return escapePathText(resource.path);
  }
  return resource.label;
}

function ActivityResourceAction({
  resource,
  action,
}: {
  readonly resource: ActivityResource;
  readonly action?: () => void;
}): ReactElement {
  const label = resourceText(resource);
  const title = resourceTitle(resource);
  if (!action) {
    return <span className="webui-tool-resource-path" title={title}>{label}</span>;
  }
  return (
    <WebuiButton
      variant="plain"
      size="regular"
      className="webui-tool-resource-path webui-activity-resource-button"
      title={title}
      onClick={() => action()}
    >
      {label}
    </WebuiButton>
  );
}

function ActivityResourceList({
  resources,
  resolveActivityResource,
  context,
}: {
  readonly resources?: readonly ActivityResource[];
  readonly resolveActivityResource?: ResolveActivityResource;
  readonly context?: ActivityResourceContext;
}): ReactElement | null {
  if (!resources || resources.length <= 1) return null;
  return (
    <ul className="webui-activity-resource-list" data-webui-activity-resource-list="true">
      {resources.map((resource, index) => {
        const action = resolveActivityResource && context ? resolveActivityResource(resource, context) : undefined;
        return (
          <li key={`${resource.kind}:${resourceTitle(resource)}:${index}`} className="webui-activity-resource-list-item">
            <ActivityResourceAction resource={resource} action={action} />
          </li>
        );
      })}
    </ul>
  );
}

/** Shared row skeleton for every reply activity type. */
function ReplyActivityRow({
  icon,
  iconNode,
  iconClassName,
  label,
  labelTitle,
  labelClassName,
  trailing,
  resource,
  resources,
  resolveActivityResource,
  resourceContext,
  defaultOpen = false,
  mountOnOpen = true,
  keepMounted = false,
  detail,
  rowClassName,
  summaryClassName,
  disclosureClassName,
  dataAttributes,
  ariaLabel,
}: {
  readonly icon: WebuiToolIcon;
  readonly iconNode?: ReactNode;
  readonly iconClassName?: string;
  readonly label: ReactNode;
  readonly labelTitle?: string;
  readonly labelClassName?: string;
  readonly trailing?: ReactNode;
  readonly resource?: ActivityResource;
  readonly resources?: readonly ActivityResource[];
  readonly resolveActivityResource?: ResolveActivityResource;
  readonly resourceContext?: ActivityResourceContext;
  readonly defaultOpen?: boolean;
  readonly mountOnOpen?: boolean;
  readonly keepMounted?: boolean;
  readonly detail: ReactNode;
  readonly rowClassName?: string;
  readonly summaryClassName?: string;
  readonly disclosureClassName?: string;
  readonly dataAttributes?: Readonly<Record<string, string | undefined>>;
  readonly ariaLabel?: string;
}): ReactElement {
  const [open, setOpen] = useState(defaultOpen);
  const toggle = (): void => {
    setOpen((value) => !value);
  };
  const disclosureId = useId();
  const singleResource = resource ?? (resources && resources.length === 1 ? resources[0] : undefined);
  const singleAction = singleResource && resolveActivityResource && resourceContext
    ? resolveActivityResource(singleResource, resourceContext)
    : undefined;
  return (
    <div
      className={rowClassName ?? "webui-tool-row webui-activity-row"}
      {...dataAttributes}
      onAnimationEnd={clearMarkdownRevealMarker}
    >
      <div className="webui-activity-row-head">
        <WebuiButton
          variant="plain"
          size="regular"
          className={["webui-tool-row-summary", summaryClassName].filter(Boolean).join(" ")}
          aria-expanded={open}
          aria-controls={disclosureId}
          aria-label={ariaLabel}
          tabIndex={singleResource && singleAction ? -1 : undefined}
          onClick={toggle}
        >
          <span className={["webui-tool-icon", `webui-tool-icon--${icon}`, iconClassName].filter(Boolean).join(" ")} aria-hidden="true">
            {iconNode ?? <ReplyToolIcon category={icon} />}
          </span>
          <span className={["webui-tool-label", labelClassName].filter(Boolean).join(" ")} title={labelTitle}>{label}</span>
          {trailing}
          {!singleResource ? (
            <WebuiMotionSlot kind="disclosure-transform" rotation={open ? 180 : 0}>
              <WebuiIconChevronDown className="webui-tool-chevron" />
            </WebuiMotionSlot>
          ) : null}
        </WebuiButton>
        {singleResource ? (
          <ActivityResourceAction resource={singleResource} action={singleAction} />
        ) : null}
        {singleResource && singleAction ? (
          <WebuiButton
            variant="plain"
            size="regular"
            className="webui-activity-row-chevron"
            aria-expanded={open}
            aria-controls={disclosureId}
            aria-label={open ? "折叠详情" : "展开详情"}
            onClick={toggle}
          >
            <WebuiMotionSlot kind="disclosure-transform" rotation={open ? 180 : 0}>
              <WebuiIconChevronDown className="webui-tool-chevron" />
            </WebuiMotionSlot>
          </WebuiButton>
        ) : null}
      </div>
      <WebuiDisclosure
        id={disclosureId}
        open={open}
        className={disclosureClassName ?? "webui-tool-row-disclosure"}
        mountOnOpen={mountOnOpen}
      >
        {keepMounted || open ? detail : null}
      </WebuiDisclosure>
    </div>
  );
}

interface ReplyToolEntry {
  readonly tool: Record<string, unknown>;
  readonly fallbackId: string;
  readonly messageId?: string;
}

interface ResolvedToolEntry extends ReplyToolEntry {
  readonly activity: ToolActivity;
  readonly identity: string;
}

function resolveToolEntry(entry: ReplyToolEntry): ResolvedToolEntry {
  const activity = projectToolActivity(entry.tool, entry.fallbackId, ptcRunCodeTitle(entry.tool));
  const identity = entry.messageId ? `${entry.messageId}:${activity.id}` : activity.id;
  return { ...entry, activity, identity };
}

function activityResources(activity: ToolActivity): readonly ActivityResource[] | undefined {
  if (activity.resources && activity.resources.length > 0) return activity.resources;
  return activity.resource ? [activity.resource] : undefined;
}

function sameResource(previous: ActivityResource | undefined, next: ActivityResource | undefined): boolean {
  if (previous === next) return true;
  if (!previous || !next || previous.kind !== next.kind || previous.label !== next.label) return false;
  switch (previous.kind) {
    case "file":
      return next.kind === "file" && previous.path === next.path &&
        previous.lineStart === next.lineStart && previous.lineEnd === next.lineEnd;
    case "directory":
    case "diff":
      return next.kind === previous.kind && previous.path === next.path;
    case "url":
      return next.kind === "url" && previous.url === next.url;
    case "session":
      return next.kind === "session" && previous.sessionId === next.sessionId;
    case "skill":
      return next.kind === "skill" && previous.name === next.name;
    default:
      return next.kind === previous.kind && previous.id === next.id;
  }
}

function sameActivity(previous: ToolActivity, next: ToolActivity): boolean {
  if (previous === next) return true;
  if (
    previous.id !== next.id ||
    previous.kind !== next.kind ||
    previous.toolName !== next.toolName ||
    previous.title !== next.title ||
    previous.typeTitle !== next.typeTitle ||
    previous.icon !== next.icon ||
    previous.status !== next.status ||
    previous.sensitive !== next.sensitive ||
    !sameResource(previous.resource, next.resource)
  ) return false;
  const previousResources = previous.resources ?? [];
  const nextResources = next.resources ?? [];
  if (previousResources.length !== nextResources.length) return false;
  for (let index = 0; index < previousResources.length; index += 1) {
    if (!sameResource(previousResources[index], nextResources[index])) return false;
  }
  return true;
}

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

/** Pretty-print a structured tool payload; plain text and partial JSON stay as-is. */
interface FormattedToolDetail {
  readonly structured: boolean;
  readonly text: string;
}

function formatToolDetailForDisplay(value: string): FormattedToolDetail {
  try {
    const parsed: unknown = JSON.parse(value);
    if (parsed !== null && typeof parsed === "object") {
      return { structured: true, text: JSON.stringify(parsed, null, 2) ?? value };
    }
  } catch {
    // Non-JSON payloads such as shell commands remain unchanged.
  }
  return { structured: false, text: value };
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
  const formatted = useMemo(() => formatToolDetailForDisplay(value), [value]);
  const overlong = formatted.text.length > 2000;
  // Structured payloads stay complete inside the existing scroll box; plain
  // text keeps its bounded preview. Neither long form is wrapped glyph by glyph.
  const displayValue = formatted.structured || !overlong
    ? formatted.text
    : `${formatted.text.slice(0, 2000)}...`;
  const reveal = shownSurfaces && active && textKey && !overlong
    ? { shownSurfaces, textKey }
    : undefined;
  return (
    <WebuiStack as="section" gap="small" className="webui-tool-detail-section">
      <div className={error ? "webui-tool-detail-label is-error" : "webui-tool-detail-label"}>{label}</div>
      <pre>{reveal ? <ReplyRevealText {...reveal} text={displayValue} active settledOnMount /> : displayValue}</pre>
    </WebuiStack>
  );
}

const ReplyToolDetailSection = memo(ReplyToolDetailSectionView);

function ReplyToolDetailView({
  tool,
  activity,
  resources,
  shownSurfaces,
  active,
  textKeyBase,
  resolveActivityResource,
  resourceContext,
}: {
  readonly tool: Record<string, unknown>;
  readonly activity: ToolActivity;
  readonly resources?: readonly ActivityResource[];
  readonly shownSurfaces?: ShownReplySurfaces;
  readonly active?: boolean;
  readonly textKeyBase: string;
  readonly resolveActivityResource?: ResolveActivityResource;
  readonly resourceContext?: ActivityResourceContext;
}): ReactElement | null {
  const detail = useMemo(() => {
    if (activity.sensitive) return { redacted: true as const };
    const ptcOuter = isPtcOuterCall(tool);
    const ptcError = ptcOuter ? ptcErrorText(tool) : undefined;
    const error = toolCallErrorText(tool) ?? ptcError;
    const result = ptcOuter && error ? undefined : toolCallResultText(tool);
    const input = toolCallInputText(tool);
    return { redacted: false as const, input, result, error };
  }, [tool, activity]);
  if (detail.redacted) {
    return (
      <ReplyToolDetailShell title={activity.typeTitle}>
        <div className="webui-tool-detail-running">凭据操作已脱敏，仅保留摘要。</div>
      </ReplyToolDetailShell>
    );
  }
  const { input, result, error } = detail;
  const hasContent = input !== undefined || result !== undefined || error !== undefined;
  const hasResourceList = resources !== undefined && resources.length > 1;
  if (!hasContent && !hasResourceList) {
    if (activity.status === "running" || activity.status === "pending") {
      return (
        <ReplyToolDetailShell title={activity.typeTitle}>
          <div className="webui-tool-detail-running">运行中…</div>
        </ReplyToolDetailShell>
      );
    }
    if (activity.status === "error") {
      return (
        <ReplyToolDetailShell title={activity.typeTitle}>
          <ReplyToolDetailSection label="错误" value="执行失败" error />
        </ReplyToolDetailShell>
      );
    }
    return null;
  }
  return (
    <ReplyToolDetailShell title={activity.typeTitle}>
      <ActivityResourceList resources={resources} resolveActivityResource={resolveActivityResource} context={resourceContext} />
      {input !== undefined ? <ReplyToolDetailSection label="输入" value={input} shownSurfaces={shownSurfaces} active={active} textKey={`${textKeyBase}:input`} /> : null}
      {result !== undefined ? <ReplyToolDetailSection label="结果" value={result} shownSurfaces={shownSurfaces} active={active} textKey={`${textKeyBase}:result`} /> : null}
      {error !== undefined
        ? <ReplyToolDetailSection label="错误" value={error} error shownSurfaces={shownSurfaces} active={active} textKey={`${textKeyBase}:error`} />
        : activity.status === "error"
          ? <ReplyToolDetailSection label="错误" value="执行失败" error />
          : null}
    </ReplyToolDetailShell>
  );
}

const ReplyToolDetail = memo(ReplyToolDetailView);

function ReplyToolRowView({
  entry,
  shownSurfaces,
  active,
  settled,
  resolveActivityResource,
  resourceContext,
}: {
  readonly entry: ResolvedToolEntry;
  readonly shownSurfaces?: ShownReplySurfaces;
  readonly active?: boolean;
  readonly settled?: boolean;
  readonly resolveActivityResource?: ResolveActivityResource;
  readonly resourceContext?: ActivityResourceContext;
}): ReactElement {
  const { tool, activity, identity } = entry;
  const resources = activityResources(activity);
  const resource = activity.resource ?? (resources && resources.length === 1 ? resources[0] : undefined);
  const statusLabel = activity.status === "completed" ? undefined : toolCallStatusLabel(activity.status);
  const labelText = `${activity.title}${statusLabel ? ` · ${statusLabel}` : ""}`;
  const revealActive = active === true && settled !== true;
  return (
    <ReplyActivityRow
      icon={activity.icon}
      label={(
        <ReplyRevealText
          shownSurfaces={shownSurfaces}
          textKey={`${identity}:label`}
          text={labelText}
          active={revealActive}
        />
      )}
      labelTitle={activity.title}
      resource={resource}
      resources={resources}
      resolveActivityResource={resolveActivityResource}
      resourceContext={resourceContext}
      dataAttributes={{
        "data-webui-tool-call": activity.toolName,
        "data-webui-tool-status": activity.status,
      }}
      detail={(
        <ReplyToolDetail
          tool={tool}
          activity={activity}
          resources={resources}
          shownSurfaces={shownSurfaces}
          active={revealActive}
          textKeyBase={identity}
          resolveActivityResource={resolveActivityResource}
          resourceContext={resourceContext}
        />
      )}
    />
  );
}

const ReplyToolRow = memo(
  ReplyToolRowView,
  (previous, next) =>
    previous.entry.tool === next.entry.tool &&
    sameActivity(previous.entry.activity, next.entry.activity) &&
    previous.entry.identity === next.entry.identity &&
    previous.entry.fallbackId === next.entry.fallbackId &&
    previous.entry.messageId === next.entry.messageId &&
    previous.shownSurfaces === next.shownSurfaces &&
    previous.active === next.active &&
    previous.settled === next.settled &&
    previous.resolveActivityResource === next.resolveActivityResource &&
    previous.resourceContext?.sessionId === next.resourceContext?.sessionId &&
    previous.resourceContext?.workspaceDir === next.resourceContext?.workspaceDir,
);

function ReplyToolIcon({ category }: { readonly category: WebuiToolIcon }): ReactElement {
  const icons = {
    command: IconTerminal2, file: IconFile, code: IconCode, search: IconSearch,
    web: IconWorld, browser: IconBrowser, logo: IconHexagon, memory: IconBrain,
    image: IconPhoto, video: IconVideo, music: IconMusic, tool: IconHammer,
    task: IconListCheck, bot: IconRobot, goal: IconTarget, thinking: IconBrain,
    combine: IconSquares, skill: IconBook,
  } as const;
  const Glyph = icons[category];
  return <Glyph aria-hidden="true" size={20} stroke={1.55} />;
}

interface ReplyToolResultsProps {
  readonly entries: readonly ResolvedToolEntry[];
  readonly authoritativeDiffAvailable?: boolean;
  readonly showEditToolRows?: boolean;
  readonly shownSurfaces?: ShownReplySurfaces;
  readonly active?: boolean;
  readonly settled?: boolean;
  readonly resolveActivityResource?: ResolveActivityResource;
  readonly resourceContext?: ActivityResourceContext;
}

function sameResolvedEntries(
  previous: readonly ResolvedToolEntry[],
  next: readonly ResolvedToolEntry[],
): boolean {
  if (previous === next) return true;
  if (previous.length !== next.length) return false;
  for (let index = 0; index < previous.length; index += 1) {
    const left = previous[index];
    const right = next[index];
    if (
      !left ||
      !right ||
      left.tool !== right.tool ||
      left.identity !== right.identity ||
      left.fallbackId !== right.fallbackId ||
      left.messageId !== right.messageId ||
      !sameActivity(left.activity, right.activity)
    ) return false;
  }
  return true;
}

/** Tool rows remain the fallback only when the runtime diff facade is absent. */
function ReplyToolResultsView({
  entries,
  authoritativeDiffAvailable = false,
  showEditToolRows = false,
  shownSurfaces,
  active,
  settled,
  resolveActivityResource,
  resourceContext,
}: ReplyToolResultsProps): ReactElement | null {
  const [expanded, setExpanded] = useState(false);
  const statsDisclosureId = useId();
  const edits = entries.filter((entry) => isWebuiEditTool(entry.tool));
  const others = entries.filter((entry) => !isWebuiEditTool(entry.tool));
  const renderRows = (rows: readonly ResolvedToolEntry[]) =>
    rows.map((entry) => (
      <ReplyToolRow
        key={entry.identity}
        entry={entry}
        shownSurfaces={shownSurfaces}
        active={active}
        settled={settled}
        resolveActivityResource={resolveActivityResource}
        resourceContext={resourceContext}
      />
    ));
  if (edits.length === 0) {
    return (
      <WebuiStack gap="small" className="webui-tool-list" data-webui-tool-list="true">
        {renderRows(entries)}
      </WebuiStack>
    );
  }
  if (authoritativeDiffAvailable) {
    return (
      <WebuiStack gap="small" className="webui-tool-list" data-webui-tool-list="true">
        {renderRows(showEditToolRows ? entries : others)}
      </WebuiStack>
    );
  }
  const stats = edits.map((entry) => webuiEditFileStat(entry.tool));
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
  sameResolvedEntries(previous.entries, next.entries) &&
  previous.authoritativeDiffAvailable === next.authoritativeDiffAvailable &&
  previous.showEditToolRows === next.showEditToolRows &&
  previous.shownSurfaces === next.shownSurfaces &&
  previous.active === next.active &&
  previous.settled === next.settled &&
  previous.resolveActivityResource === next.resolveActivityResource &&
  previous.resourceContext?.sessionId === next.resourceContext?.sessionId &&
  previous.resourceContext?.workspaceDir === next.resourceContext?.workspaceDir,
);

export type ReplyActivityGroupItem =
  | { readonly type: "thinking"; readonly text: string; readonly durationMs?: number; readonly identity?: string }
  | {
      readonly type: "tool";
      readonly tool: Record<string, unknown>;
      readonly fallbackId?: string;
      readonly messageId?: string;
    };

interface ReplyActivityGroupProps {
  readonly activityItems: readonly ReplyActivityGroupItem[];
  readonly authoritativeDiffAvailable?: boolean;
  readonly initiallyExpanded?: boolean;
  readonly fallbackThinkingCount?: number;
  readonly shownSurfaces?: ShownReplySurfaces;
  readonly active?: boolean;
  readonly settled?: boolean;
  readonly messageId?: string;
  readonly resolveActivityResource?: ResolveActivityResource;
  readonly resourceContext?: ActivityResourceContext;
}

function sameActivityItems(
  previous: readonly ReplyActivityGroupItem[],
  next: readonly ReplyActivityGroupItem[],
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
      if (left.text !== right.text || left.durationMs !== right.durationMs || left.identity !== right.identity) return false;
    } else if (left.type === "tool" && right.type === "tool") {
      if (left.tool !== right.tool || left.fallbackId !== right.fallbackId || left.messageId !== right.messageId) return false;
    }
  }
  return true;
}

/** Activity group: a 16px activity header and a timeline body. */
function ReplyActivityGroupView({
  activityItems,
  authoritativeDiffAvailable = false,
  initiallyExpanded = false,
  fallbackThinkingCount,
  shownSurfaces,
  active,
  settled,
  messageId,
  resolveActivityResource,
  resourceContext,
}: ReplyActivityGroupProps): ReactElement | null {
  const projectedItems = useMemo(() => activityItems.map((item, index) => {
    if (item.type === "thinking") {
      return {
        kind: "thinking" as const,
        item,
        identity: item.identity ?? `${messageId ?? "group"}:thinking-${index}`,
      };
    }
    const itemMessageId = item.messageId ?? messageId;
    return {
      kind: "tool" as const,
      entry: resolveToolEntry({
        tool: item.tool,
        fallbackId: item.fallbackId ?? `part-${index}`,
        ...(itemMessageId ? { messageId: itemMessageId } : {}),
      }),
    };
  }), [activityItems, messageId]);
  const resolvedEntries = projectedItems.flatMap((item) => item.kind === "tool" ? [item.entry] : []);
  const toolActive = resolvedEntries.some((entry) => {
    const status = entry.activity.status;
    return status === "pending" || status === "running";
  });
  const [readerChoice, setReaderChoice] = useState<boolean | undefined>(undefined);
  const open = readerChoice ?? (toolActive || initiallyExpanded);
  const disclosureId = useId();
  if (resolvedEntries.length === 0) return null;
  const localThinkingCount = activityItems.filter((item) => item.type === "thinking").length;
  const thinkingCount = localThinkingCount > 0 ? localThinkingCount : fallbackThinkingCount ?? 0;
  const summary = [
    ...(thinkingCount > 0 ? [`思考 ${thinkingCount} 次`] : []),
    webuiActivitySummary(resolvedEntries.map((entry) => entry.tool)),
  ].join("，");
  const categories = [...new Set(resolvedEntries.map((entry) => entry.activity.icon))];
  const iconCategory: WebuiToolIcon = categories.length > 1 ? "combine" : categories[0] ?? "tool";
  const detailItems: ReactElement[] = [];
  let toolRun = 0;
  for (let index = 0; index < projectedItems.length; index += 1) {
    const item = projectedItems[index];
    if (!item) continue;
    if (item.kind === "thinking") {
      detailItems.push(
        <ReplyThinkingBlock
          key={item.identity}
          text={item.item.text}
          durationMs={item.item.durationMs}
          shownSurfaces={shownSurfaces}
          active={active}
          settled={settled}
          revealKey={`${item.identity}:thinking`}
        />,
      );
      continue;
    }
    const runEntries: ResolvedToolEntry[] = [];
    while (projectedItems[index]?.kind === "tool") {
      const next = projectedItems[index];
      if (next?.kind === "tool") runEntries.push(next.entry);
      index += 1;
    }
    index -= 1;
    detailItems.push(
      <ReplyToolResults
        key={`${messageId ?? "group"}:tool-run-${toolRun}`}
        entries={runEntries}
        authoritativeDiffAvailable={authoritativeDiffAvailable}
        showEditToolRows
        shownSurfaces={shownSurfaces}
        active={active}
        settled={settled}
        resolveActivityResource={resolveActivityResource}
        resourceContext={resourceContext}
      />,
    );
    toolRun += 1;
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
          <div className="activity-group-items">{detailItems}</div>
        </div>
      </WebuiDisclosure>
    </section>
  );
}

export const ReplyActivityGroup = memo(ReplyActivityGroupView, (previous, next) =>
  sameActivityItems(previous.activityItems, next.activityItems) &&
  previous.authoritativeDiffAvailable === next.authoritativeDiffAvailable &&
  previous.initiallyExpanded === next.initiallyExpanded &&
  previous.fallbackThinkingCount === next.fallbackThinkingCount &&
  previous.shownSurfaces === next.shownSurfaces &&
  previous.active === next.active &&
  previous.settled === next.settled &&
  previous.messageId === next.messageId &&
  previous.resolveActivityResource === next.resolveActivityResource &&
  previous.resourceContext?.sessionId === next.resourceContext?.sessionId &&
  previous.resourceContext?.workspaceDir === next.resourceContext?.workspaceDir,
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
  const viewport = useRef<HTMLDivElement>(null);
  const content = useRef<HTMLDivElement>(null);
  const hasText = Boolean(text.trim());
  useLayoutEffect(() => {
    if (!active || !viewport.current || !content.current) return;
    return followThinkingContent(viewport.current, content.current);
  }, [active, hasText]);
  if (!hasText) return null;
  return (
    <ReplyActivityRow
      rowClassName="webui-thinking-block"
      dataAttributes={{ "data-webui-thinking-block": "true" }}
      icon="thinking"
      label={summaryLabel}
      labelTitle={summaryLabel}
      trailing={!active && durationMs !== undefined && durationMs > 0
        ? <span className="webui-thinking-elapsed">{Math.max(1, Math.floor(durationMs / 1000))}s</span>
        : null}
      defaultOpen
      mountOnOpen={false}
      keepMounted
      detail={(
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
      )}
    />
  );
}

export const ReplyThinkingBlock = memo(ReplyThinkingBlockView);

export function ReplyDelegationRow({
  message,
  onOpenFile,
  workspaceDir,
}: {
  readonly message: Record<string, unknown>;
  readonly onOpenFile?: (reference: import("../../markdown/contracts/file-reference.js").MarkdownFileReference) => void;
  readonly workspaceDir?: string;
}): ReactElement {
  const from = String(message.fromAgent ?? "Agent");
  const to = String(message.toAgent ?? "Agent");
  const label = `${from} 发给 ${to}`;
  return (
    <ReplyActivityRow
      rowClassName="webui-agent-delegation"
      dataAttributes={{ "data-webui-agent-activity": "delegation" }}
      icon="bot"
      label={label}
      labelTitle={label}
      defaultOpen
      mountOnOpen
      detail={(
        <div className="webui-agent-delegation-detail">
          {typeof message.content === "string"
            ? <MarkdownDocument source={message.content} onOpenFile={onOpenFile} workspaceDir={workspaceDir} />
            : null}
        </div>
      )}
    />
  );
}

export function ReplyRuntimeWarningRow({
  title,
  meta,
  text,
  onOpenFile,
  workspaceDir,
}: {
  readonly title: string;
  readonly meta?: string;
  readonly text: string;
  readonly onOpenFile?: (reference: import("../../markdown/contracts/file-reference.js").MarkdownFileReference) => void;
  readonly workspaceDir?: string;
}): ReactElement {
  return (
    <ReplyActivityRow
      rowClassName="webui-runtime-warning"
      dataAttributes={{ "data-webui-runtime-warning": "true", role: "note" }}
      icon="tool"
      iconNode={<WebuiIconAlertTriangle className="webui-runtime-warning-icon" />}
      label={(
        <>
          <span>{title}</span>
          {meta ? <span className="webui-runtime-warning-meta">{meta}</span> : null}
        </>
      )}
      labelTitle={meta ? `${title} · ${meta}` : title}
      labelClassName="webui-runtime-warning-title"
      defaultOpen
      mountOnOpen
      detail={<MarkdownDocument source={text} onOpenFile={onOpenFile} workspaceDir={workspaceDir} />}
    />
  );
}

export function ReplyAgentJoinedGroup({
  agents,
  resolveActivityResource,
  resourceContext,
}: {
  readonly agents: readonly Record<string, unknown>[];
  readonly resolveActivityResource?: ResolveActivityResource;
  readonly resourceContext?: ActivityResourceContext;
}): ReactElement | null {
  if (agents.length === 0) return null;
  return (
    <ReplyActivityRow
      rowClassName="webui-agent-joined-group"
      dataAttributes={{ "data-webui-agent-activity": "agent-joined-group" }}
      icon="bot"
      label="分配任务"
      labelTitle="分配任务"
      defaultOpen={false}
      mountOnOpen
      resolveActivityResource={resolveActivityResource}
      resourceContext={resourceContext}
      detail={(
        <ReplyAgentJoinedList
          agents={agents}
          resolveActivityResource={resolveActivityResource}
          resourceContext={resourceContext}
        />
      )}
    />
  );
}

function ReplyAgentJoinedList({
  agents,
  resolveActivityResource,
  resourceContext,
}: {
  readonly agents: readonly Record<string, unknown>[];
  readonly resolveActivityResource?: ResolveActivityResource;
  readonly resourceContext?: ActivityResourceContext;
}): ReactElement {
  return (
    <div className="webui-agent-joined-list" data-testid="agent-task-list">
      {agents.map((agent, index) => {
        const name = String(agent.agentName ?? agent.name ?? "Agent");
        const title = String(agent.title ?? name);
        const sessionId = typeof agent.sessionId === "string" && agent.sessionId.trim() ? agent.sessionId.trim() : undefined;
        const resource: ActivityResource | undefined = sessionId
          ? { kind: "session", sessionId, label: name }
          : undefined;
        const action = resource ? resolveActivityResource?.(resource, resourceContext ?? { sessionId: "", workspaceDir: "" }) : undefined;
        const content = (
          <>
            <WebuiAgentAvatar agent={agent} size="compact" />
            <span className="webui-agent-joined-name">@{name}</span>
            <span className="webui-agent-joined-title">{title}</span>
          </>
        );
        const attributes = {
          "data-testid": "agent-task-row",
          "data-webui-agent-task-session": sessionId,
        };
        return action ? (
          <WebuiButton
            key={String(agent.sessionId ?? `${name}-${index}`)}
            variant="plain"
            size="regular"
            className="webui-agent-joined-row"
            onClick={() => action()}
            {...attributes}
          >
            {content}
          </WebuiButton>
        ) : (
          <div
            key={String(agent.sessionId ?? `${name}-${index}`)}
            className="webui-agent-joined-row"
            {...attributes}
          >
            {content}
          </div>
        );
      })}
    </div>
  );
}
