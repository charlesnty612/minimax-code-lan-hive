// Tool call block projection — one declaration owns tool naming, icons,
// status, resources and the activity summary. Raw wire records still use both
// camelCase and snake_case spellings; readers below normalise that variety.

import { basenamePath } from "../../../projection/common/paths.js";

/** Best-effort extraction of the rendered tool result. Accepts the runtime's
 *  multiple key spellings and JSON-serialises object payloads so the panel
 *  always has something to show. */
function toolCallRawResultValue(tool: Record<string, unknown>): unknown {
  return (
    tool.tool_call_result_data ??
    tool.toolCallResultData ??
    tool.result ??
    tool.output
  );
}

export function toolCallResultText(
  tool: Record<string, unknown>,
): string | undefined {
  const value = toolCallRawResultValue(tool);
  if (typeof value === "string" && value.trim()) return value;
  if (!value || typeof value !== "object") return undefined;
  try {
    return JSON.stringify(value);
  } catch {
    return undefined;
  }
}

export function toolCallErrorText(tool: Record<string, unknown>): string | undefined {
  const value = tool.error ?? tool.tool_call_error ?? tool.toolCallError;
  if (typeof value === "string" && value.trim()) return value;
  if (!value || typeof value !== "object") return undefined;
  try {
    return JSON.stringify(value);
  } catch {
    return undefined;
  }
}

/** Normalised tool name — accepts both camelCase and snake_case spellings
 *  and falls back to `"tool"` so the renderer never has to special-case a
 *  missing name. */
export function toolCallName(tool: Record<string, unknown>): string {
  const value =
    tool.tool_call_name ??
    tool.toolCallName ??
    tool.tool_name ??
    tool.toolName ??
    tool.name;
  return typeof value === "string" && value.trim() ? value.trim() : "tool";
}

/** Stable real call id, in either wire spelling. */
export function toolCallId(tool: Record<string, unknown>): string | undefined {
  const value = tool.toolCallId ?? tool.id ?? tool.tool_call_id;
  return typeof value === "string" && value.trim() ? value.trim() : undefined;
}

/** Parent call id of a child call, in either wire spelling. */
export function toolParentCallId(
  tool: Record<string, unknown>,
): string | undefined {
  const value = tool.parentToolCallId ?? tool.parent_tool_call_id;
  return typeof value === "string" && value.trim() ? value.trim() : undefined;
}

const TASK_SESSION_KEYS = [
  "sub_session_id",
  "subSessionId",
  "session_id",
  "sessionId",
  "child_session_id",
  "childSessionId",
] as const;
const TASK_ID_KEYS = ["task_id", "taskId"] as const;

function decodeTaskXmlAttribute(value: string): string {
  return value
    .replace(/&quot;/gu, "\"")
    .replace(/&apos;/gu, "'")
    .replace(/&lt;/gu, "<")
    .replace(/&gt;/gu, ">")
    .replace(/&amp;/gu, "&");
}

function collectTaskResultTexts(
  value: unknown,
  output: string[],
  depth = 0,
): void {
  if (depth > 6 || output.length >= 64) return;
  if (typeof value === "string") {
    const trimmed = value.trim();
    if (trimmed.startsWith("{") || trimmed.startsWith("[")) {
      try {
        collectTaskResultTexts(JSON.parse(trimmed) as unknown, output, depth + 1);
        return;
      } catch {
        // A plain string that merely starts with a brace: keep it below.
      }
    }
    output.push(value);
    return;
  }
  if (Array.isArray(value)) {
    for (const item of value) collectTaskResultTexts(item, output, depth + 1);
    return;
  }
  const record = recordValue(value);
  if (!record) return;
  for (const nested of Object.values(record)) {
    collectTaskResultTexts(nested, output, depth + 1);
  }
}

function parseTaskResultXmlIdentity(
  text: string,
  sessionIds: string[],
  taskIds: string[],
): void {
  if (!text.includes("<task_")) return;
  const tagPattern = /<task_[a-z0-9_]+(?:\s[^>]*)?>/giu;
  const attributePattern = /(session_id|sub_session_id|task_id)\s*=\s*(?:"([^"]*)"|'([^']*)')/giu;
  for (const tag of text.match(tagPattern) ?? []) {
    attributePattern.lastIndex = 0;
    let attribute: RegExpExecArray | null;
    while ((attribute = attributePattern.exec(tag)) !== null) {
      const value = decodeTaskXmlAttribute(attribute[2] ?? attribute[3] ?? "").trim();
      if (!value) continue;
      if (attribute[1] === "task_id") taskIds.push(value);
      else sessionIds.push(value);
    }
  }
}

/** Explicit stable identities a task tool call already carries. Never derives
 *  a child from array position, agent name, or a description. */
function taskExecutionIdentity(tool: Record<string, unknown>): {
  readonly sessionIds: readonly string[];
  readonly taskIds: readonly string[];
} {
  const args = toolCallArguments(tool);
  const argSources = args ? [args] : [];
  if (args) {
    for (const key of ["arguments", "args", "input"] as const) {
      const nested = recordValue(args[key]);
      if (nested) argSources.push(nested);
    }
  }
  const resultRecord = toolResultRecord(tool);
  const resultSources: Record<string, unknown>[] = [];
  if (resultRecord) collectResultRecords(resultRecord, resultSources);
  const sources = [...argSources, ...resultSources];
  const sessionIds: string[] = [];
  const taskIds: string[] = [];
  const add = (list: string[], value: string | undefined): void => {
    if (value && !list.includes(value)) list.push(value);
  };
  for (const source of sources) {
    for (const key of TASK_SESSION_KEYS) add(sessionIds, nonEmptyString(source[key]));
    for (const key of TASK_ID_KEYS) add(taskIds, nonEmptyString(source[key]));
  }
  for (const entry of structuredRecords(resultSources, ["subagent_executions"])) {
    for (const key of TASK_SESSION_KEYS) add(sessionIds, nonEmptyString(entry[key]));
    for (const key of TASK_ID_KEYS) add(taskIds, nonEmptyString(entry[key]));
  }
  const texts: string[] = [];
  collectTaskResultTexts(toolCallRawResultValue(tool), texts);
  for (const text of texts) parseTaskResultXmlIdentity(text, sessionIds, taskIds);
  return { sessionIds, taskIds };
}

function collapseSubagentExecutionFacts(
  facts: readonly WebuiSubagentExecutionFact[],
): readonly WebuiSubagentExecutionFact[] {
  const byExecution = new Map<string, WebuiSubagentExecutionFact>();
  for (const fact of facts) {
    const key = `${fact.childSessionId}\u0000${fact.toolCallId ?? ""}\u0000${fact.turnId ?? ""}`;
    const existing = byExecution.get(key);
    if (!existing) {
      byExecution.set(key, fact);
      continue;
    }
    const existingTerminal = existing.status !== "started";
    if (!existingTerminal) byExecution.set(key, fact);
  }
  return [...byExecution.values()];
}

function aggregateSubagentExecutionStatus(
  facts: readonly WebuiSubagentExecutionFact[],
): WebuiSubagentExecutionStatus {
  const statuses = new Set(facts.map((fact) => fact.status));
  if (statuses.has("started")) return "started";
  if (statuses.has("failed")) return "failed";
  if (statuses.has("aborted")) return "aborted";
  if (statuses.has("interrupted")) return "interrupted";
  return "completed";
}

/** Attach matched public lifecycle facts to one task tool call. Matching uses
 *  the explicit tool call id or the child session id from the tool's result. */
export function attachSubagentExecutionsToTool(
  tool: Record<string, unknown>,
  facts: readonly WebuiSubagentExecutionFact[],
): Record<string, unknown> | undefined {
  if (normalizeToolName(toolCallName(tool)) !== "task" || facts.length === 0) return undefined;
  const callId = toolCallId(tool);
  const identity = taskExecutionIdentity(tool);
  const matched = facts.filter((fact) => {
    if (fact.toolCallId && callId) return fact.toolCallId === callId;
    return identity.sessionIds.includes(fact.childSessionId);
  });
  if (matched.length === 0) return undefined;
  const collapsed = collapseSubagentExecutionFacts(matched);
  const status = aggregateSubagentExecutionStatus(collapsed);
  const annotation: SubagentExecutionAnnotation = { status, facts: collapsed };
  return { ...tool, [SUBAGENT_EXECUTION_FIELD]: annotation };
}

function normalizeToolName(rawName: string): string {
  return rawName.trim().toLowerCase().replace(/[\s-]+/gu, "_");
}

/** PTC outer program call: `run_code`, not itself a child, and not a plugin's
 *  own provenance-bearing call. Shared by PTC flattening, the row detail
 *  contract and the activity summary so the parent/plugin conditions and
 *  tool-name normalisation cannot drift. */
export function isPtcOuterCall(tool: Record<string, unknown>): boolean {
  if (normalizeToolName(toolCallName(tool)) !== "run_code") return false;
  if (toolParentCallId(tool) !== undefined) return false;
  const provenances = tool.pluginProvenances ?? tool.plugin_provenances;
  return !(Array.isArray(provenances) && provenances.length > 0);
}

const SKILL_NAME_KEYS = ["skillName", "skill_name", "skill", "name"] as const;

const TOOL_CALL_ARGUMENT_KEYS = [
  "tool_call_args",
  "toolCallArgs",
  "tool_call_args_json",
  "toolCallArgsJson",
  "input",
  "args",
] as const;

/** Argument payload candidates in their wire precedence order. */
function toolCallArgumentValues(tool: Record<string, unknown>): readonly unknown[] {
  return TOOL_CALL_ARGUMENT_KEYS.map((key) => tool[key]);
}

function recordValue(value: unknown): Record<string, unknown> | undefined {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;
}

const argumentCache = new WeakMap<
  Record<string, unknown>,
  Record<string, unknown> | undefined
>();

/** Parse the first object-shaped argument payload; string payloads are JSON. */
function toolCallArguments(
  tool: Record<string, unknown>,
): Record<string, unknown> | undefined {
  if (argumentCache.has(tool)) return argumentCache.get(tool);
  let parsedArgs: Record<string, unknown> | undefined;
  for (const candidate of toolCallArgumentValues(tool)) {
    let parsed: unknown = candidate;
    if (typeof candidate === "string") {
      const trimmed = candidate.trim();
      if (!trimmed) continue;
      try {
        parsed = JSON.parse(trimmed) as unknown;
      } catch {
        continue;
      }
    }
    const record = recordValue(parsed);
    if (record) {
      parsedArgs = record;
      break;
    }
  }
  argumentCache.set(tool, parsedArgs);
  return parsedArgs;
}

function nonEmptyString(value: unknown): string | undefined {
  return typeof value === "string" && value.trim() ? value.trim() : undefined;
}

function firstString(
  sources: readonly Record<string, unknown>[],
  keys: readonly string[],
): string | undefined {
  for (const key of keys) {
    for (const source of sources) {
      const value = nonEmptyString(source[key]);
      if (value) return value;
    }
  }
  return undefined;
}

function positiveInteger(value: unknown): number | undefined {
  const number = typeof value === "number" ? value : typeof value === "string" ? Number(value) : NaN;
  return Number.isInteger(number) && number > 0 ? number : undefined;
}

// ── Unified tool declaration registry ───────────────────────────────────

type WebuiToolCallStatus = "pending" | "running" | "completed" | "error" | "cancelled" | "unknown";

export type WebuiSubagentExecutionStatus =
  | "started"
  | "completed"
  | "failed"
  | "aborted"
  | "interrupted";

/** One durable public `subagent.execution` lifecycle fact. */
export interface WebuiSubagentExecutionFact {
  readonly childSessionId: string;
  readonly parentSessionId?: string;
  readonly turnId?: string;
  readonly agentName?: string;
  readonly status: WebuiSubagentExecutionStatus;
  readonly toolCallId?: string;
  readonly timestamp?: number;
}

interface SubagentExecutionAnnotation {
  readonly status: WebuiSubagentExecutionStatus;
  readonly facts: readonly WebuiSubagentExecutionFact[];
}

const SUBAGENT_EXECUTION_FIELD = "webuiSubagentExecution";

function subagentExecutionAnnotation(
  tool: Record<string, unknown>,
): SubagentExecutionAnnotation | undefined {
  const value = recordValue(tool[SUBAGENT_EXECUTION_FIELD]);
  if (!value || !Array.isArray(value.facts)) return undefined;
  const status = value.status;
  if (
    status !== "started" &&
    status !== "completed" &&
    status !== "failed" &&
    status !== "aborted" &&
    status !== "interrupted"
  ) return undefined;
  return {
    status,
    facts: value.facts as readonly WebuiSubagentExecutionFact[],
  };
}

function subagentExecutionToolStatus(
  status: WebuiSubagentExecutionStatus,
): WebuiToolCallStatus {
  switch (status) {
    case "started": return "running";
    case "completed": return "completed";
    case "failed": return "error";
    case "aborted":
    case "interrupted": return "cancelled";
  }
}

/** Parse a public Runtime `subagent.execution` fact. Recovery markers are not
 *  public facts and are rejected here before this function is called. */
export function parseSubagentExecutionFact(
  value: unknown,
): WebuiSubagentExecutionFact | undefined {
  const fact = recordValue(value);
  if (!fact || fact.eventType !== "subagent.execution") return undefined;
  const childSessionId = nonEmptyString(fact.child_session_id) ?? nonEmptyString(fact.childSessionId);
  const status = fact.status;
  if (
    !childSessionId ||
    (status !== "started" &&
      status !== "completed" &&
      status !== "failed" &&
      status !== "aborted" &&
      status !== "interrupted")
  ) return undefined;
  const parentSessionId =
    nonEmptyString(fact.parent_session_id) ?? nonEmptyString(fact.parentSessionId);
  const turnId = nonEmptyString(fact.turn_id) ?? nonEmptyString(fact.turnId);
  const agentName = nonEmptyString(fact.agent_name) ?? nonEmptyString(fact.agentName);
  const toolCallId = nonEmptyString(fact.tool_call_id) ?? nonEmptyString(fact.toolCallId);
  const timestamp = typeof fact.timestamp === "number" && Number.isFinite(fact.timestamp)
    ? fact.timestamp
    : undefined;
  return {
    childSessionId,
    status,
    ...(parentSessionId ? { parentSessionId } : {}),
    ...(turnId ? { turnId } : {}),
    ...(agentName ? { agentName } : {}),
    ...(toolCallId ? { toolCallId } : {}),
    ...(timestamp !== undefined ? { timestamp } : {}),
  };
}

export type WebuiToolIcon = "command" | "file" | "code" | "search" | "web" | "browser" | "logo" | "memory" | "image" | "video" | "music" | "combine" | "task" | "bot" | "goal" | "skill" | "tool" | "thinking";

type ToolStatsKind =
  | "command"
  | "file"
  | "file-edit"
  | "file-delete"
  | "find"
  | "search"
  | "skill"
  | "plugin"
  | "ptc"
  | "web"
  | "browser"
  | "media"
  | "agent"
  | "task"
  | "goal"
  | "interaction"
  | "memory"
  | "session"
  | "schedule"
  | "space"
  | "desktop"
  | "miniapp"
  | "tool";

interface WebuiToolDefinition {
  readonly aliases: readonly string[];
  readonly icon: WebuiToolIcon;
  readonly title: string;
  readonly kind: ToolStatsKind;
}

function toolDef(
  aliases: readonly string[],
  icon: WebuiToolIcon,
  title: string,
  kind: ToolStatsKind,
): WebuiToolDefinition {
  return { aliases, icon, title, kind };
}

const DESKTOP_TOOLS: readonly (readonly [string, string])[] = [
  ["computer_app_list", "查找应用"],
  ["computer_window_list", "查找窗口"],
  ["computer_display_list", "查看显示器"],
  ["computer_window_set_frame", "调整窗口位置和大小"],
  ["computer_desktop_state", "查看桌面"],
  ["computer_app_launch", "启动应用"],
  ["computer_app_activate", "激活应用"],
  ["computer_app_state", "查看应用"],
  ["computer_click", "点击"],
  ["computer_drag", "拖动"],
  ["computer_type", "输入文字"],
  ["computer_set_value", "设置内容"],
  ["computer_select_text", "选择文字"],
  ["computer_key", "按下按键"],
  ["computer_scroll", "滚动"],
  ["computer_secondary_action", "打开菜单"],
  ["computer_verify_state", "确认应用状态"],
  ["computer_zoom", "放大查看窗口"],
  ["computer_batch", "连续执行多个操作"],
];

interface MediaCapability {
  readonly names: readonly string[];
  readonly extraAliases?: readonly string[];
  readonly icon: WebuiToolIcon;
  readonly title: string;
}

const MEDIA_CAPABILITIES: readonly MediaCapability[] = [
  {
    names: ["images_understand", "describe_image", "describe_images"],
    extraAliases: ["image_understanding", "understanding_images"],
    icon: "image",
    title: "理解图片",
  },
  {
    names: ["view_image"],
    extraAliases: ["read_image"],
    icon: "image",
    title: "读取图片",
  },
  {
    names: ["image_synthesize", "generate_image"],
    extraAliases: ["image_generation", "generate_images"],
    icon: "image",
    title: "生成图片",
  },
  {
    names: ["images_search_and_download"],
    extraAliases: ["search_download_images"],
    icon: "image",
    title: "搜索并下载图片",
  },
  {
    names: ["image_query", "search_images"],
    extraAliases: ["image_search"],
    icon: "image",
    title: "搜索图片",
  },
  {
    names: ["image_reverse_search", "reverse_image_search"],
    icon: "image",
    title: "以图搜图",
  },
  {
    names: ["remove_image_background"],
    icon: "image",
    title: "移除图片背景",
  },
  {
    names: ["enhance_image"],
    icon: "image",
    title: "增强图片",
  },
  {
    names: ["videos_understand"],
    extraAliases: ["video_understanding"],
    icon: "video",
    title: "理解视频",
  },
  {
    names: ["gen_videos", "batch_text_to_video", "batch_image_to_video", "video_generation"],
    extraAliases: ["generate_video", "batch_generate_videos", "image_to_video"],
    icon: "video",
    title: "生成视频",
  },
  {
    names: ["submit_video_generation"],
    icon: "video",
    title: "生成视频",
  },
  {
    names: ["query_video_generation"],
    extraAliases: ["check_video_progress"],
    icon: "video",
    title: "查询视频进度",
  },
  {
    names: ["audios_understand"],
    extraAliases: ["audio_understanding", "understand_audio"],
    icon: "music",
    title: "理解音频内容",
  },
  {
    names: ["get_voice_list"],
    extraAliases: ["available_voices"],
    icon: "music",
    title: "查看可用音色",
  },
  {
    names: ["transcribe_audio", "listen_audio"],
    icon: "music",
    title: "音频转文字",
  },
  {
    names: ["batch_text_to_audio", "synthesize_speech", "batch_synthesize_speech"],
    extraAliases: ["text_to_speech", "batch_text_to_speech", "batch_speech_synthesis"],
    icon: "music",
    title: "文字转语音",
  },
  {
    names: ["audio_generation"],
    extraAliases: ["generate_audio"],
    icon: "music",
    title: "生成音频",
  },
  {
    names: ["batch_text_to_music", "music_generation"],
    extraAliases: ["generate_music"],
    icon: "music",
    title: "生成音乐",
  },
];

const MEDIA_PREFIXES = [
  "matrix_",
  "connector__matrix__",
  "mcp__matrix__",
  "mcp__matrix__matrix_",
] as const;

function mediaDefinitions(): WebuiToolDefinition[] {
  return MEDIA_CAPABILITIES.map((capability) => {
    const aliases = new Set<string>([...capability.names, ...(capability.extraAliases ?? [])]);
    for (const name of capability.names) {
      for (const prefix of MEDIA_PREFIXES) aliases.add(`${prefix}${name}`);
    }
    return toolDef([...aliases], capability.icon, capability.title, "media");
  });
}

const TOOL_DEFINITIONS: readonly WebuiToolDefinition[] = [
  ...DESKTOP_TOOLS.map(([name, title]) => toolDef([name], "tool", title, "desktop")),
  toolDef(["bash"], "command", "终端", "command"),
  toolDef(["python", "python3"], "command", "Python", "command"),
  toolDef(["shell", "command", "terminal"], "command", "终端", "command"),
  toolDef(["run_code"], "command", "运行代码", "ptc"),
  toolDef(["parallel"], "combine", "并行", "ptc"),
  toolDef(["skill", "read_skill", "read_skill_file"], "skill", "加载技能", "skill"),
  toolDef(["read", "read_file"], "file", "读取文件", "file"),
  toolDef(["ls", "list_files"], "file", "列出目录", "file"),
  toolDef(["find", "glob", "findfiles", "find_files", "finding_files", "found_files", "查找文件"], "search", "查找文件", "find"),
  toolDef(["read_mcp_resource"], "file", "读取 MCP 资源", "plugin"),
  toolDef(["list_mcp_resources", "list_mcp_resource_templates"], "file", "列出 MCP 资源", "plugin"),
  toolDef(["write", "write_file"], "code", "写入文件", "file-edit"),
  toolDef(["edit", "edit_file", "str_replace", "file_edit", "apply_patch"], "code", "编辑文件", "file-edit"),
  toolDef(["delete_file"], "code", "删除文件", "file-delete"),
  toolDef(["deliver_asset", "archon.asset.deliver"], "file", "交付文件", "file"),
  toolDef(["grep"], "search", "搜索", "search"),
  toolDef(["search", "workspace_semantic_search"], "search", "搜索", "search"),
  toolDef(["code_review"], "code", "代码审查", "search"),
  toolDef(["tool_search", "find_tools"], "search", "查找工具", "search"),
  toolDef(["web", "webfetch", "web_fetch"], "web", "网页抓取", "web"),
  toolDef(["web_search"], "web", "网页搜索", "web"),
  toolDef(["website_deploy"], "web", "部署网站", "web"),
  toolDef(["web_view"], "web", "查看网页", "web"),
  toolDef(["browser", "archon.browser.call", "mcp_browser", "browser_open"], "browser", "浏览器", "browser"),
  toolDef(["matrix_mcp"], "logo", "处理媒体", "media"),
  toolDef(["mcp_call", "archon.mcp.call", "mcp_invoke"], "logo", "MCP 工具", "plugin"),
  toolDef(["mavis"], "logo", "MiniMax Code", "agent"),
  toolDef(["team"], "bot", "Agent Team", "agent"),
  toolDef(["spawn_agent"], "bot", "调用 Agent", "agent"),
  toolDef(["delegate_task", "send_input", "communicate", "archon.communication.send"], "bot", "发送消息", "agent"),
  toolDef(["wait_agent"], "bot", "等待 Agent", "agent"),
  toolDef(["resume_agent"], "bot", "恢复 Agent", "agent"),
  toolDef(["close_agent"], "bot", "关闭 Agent", "agent"),
  toolDef(["advisor"], "bot", "咨询顾问", "agent"),
  toolDef(["advisor_review"], "bot", "顾问审阅", "agent"),
  toolDef(["task"], "task", "委派任务", "agent"),
  toolDef(["task_query"], "task", "查询任务进度", "task"),
  toolDef(["task_output"], "task", "读取任务输出", "task"),
  toolDef(["task_stop"], "task", "发送停止请求", "task"),
  toolDef(["task_append"], "task", "补充任务要求", "task"),
  toolDef(["suggest_task"], "task", "建议任务", "task"),
  toolDef(["update_plan"], "task", "更新计划", "task"),
  toolDef(["exitplanmode"], "task", "结束规划", "task"),
  toolDef(["todo_write"], "task", "进度", "task"),
  toolDef(["todowrite"], "task", "更新进度", "task"),
  toolDef(["request_user_input"], "task", "请求用户输入", "interaction"),
  toolDef(["ask_user", "user_confirmation"], "task", "用户确认", "interaction"),
  toolDef(["request_feature_enable"], "task", "启用功能", "interaction"),
  toolDef(["enterplanmode"], "task", "进入计划模式", "task"),
  toolDef(["create_goal"], "goal", "创建目标", "goal"),
  toolDef(["update_goal"], "goal", "更新目标", "goal"),
  toolDef(["get_goal"], "goal", "读取目标", "goal"),
  toolDef(["secret"], "tool", "凭据管理", "interaction"),
  toolDef(["search_plugins"], "search", "搜索插件", "plugin"),
  toolDef(["request_plugin"], "tool", "推荐插件", "plugin"),
  toolDef(["miniapp"], "tool", "轻应用", "miniapp"),
  toolDef(["memory"], "memory", "读取与保存记忆", "memory"),
  toolDef(["memories_search", "memory_search", "memory_topic_search"], "search", "搜索记忆", "memory"),
  toolDef(["memories_read", "memory_read", "memory_topic_read"], "memory", "读取记忆", "memory"),
  toolDef(["memories_add_ad_hoc_note", "memory_append", "memory_topic_append", "memory_topic_create"], "memory", "保存记忆", "memory"),
  toolDef(["memory_edit", "memory_topic_edit"], "memory", "编辑记忆", "memory"),
  toolDef(["memory_topic_delete"], "memory", "删除记忆", "memory"),
  toolDef(["memory_summary_write"], "memory", "记忆摘要", "memory"),
  toolDef(["cron_create"], "task", "创建定时任务", "schedule"),
  toolDef(["cron_read"], "task", "查看定时任务", "schedule"),
  toolDef(["cron_update"], "task", "修改定时任务", "schedule"),
  toolDef(["cron_delete"], "task", "删除定时任务", "schedule"),
  toolDef(["self_reminder"], "task", "设置提醒", "schedule"),
  toolDef(["session_create"], "bot", "新建会话", "session"),
  toolDef(["session_list"], "bot", "查看会话列表", "session"),
  toolDef(["session_get"], "bot", "查看会话", "session"),
  toolDef(["session_update"], "bot", "修改会话", "session"),
  toolDef(["session_messages"], "bot", "读取会话消息", "session"),
  toolDef(["session_send"], "bot", "发送消息", "session"),
  toolDef(["session_interrupt"], "bot", "中断会话", "session"),
  toolDef(["session_wait"], "bot", "等待会话", "session"),
  toolDef(["session_delete"], "bot", "删除会话", "session"),
  toolDef(["space_list"], "file", "查看资料空间", "space"),
  toolDef(["space_stat"], "file", "查看资料空间文件", "space"),
  toolDef(["space_search"], "file", "搜索资料空间", "space"),
  toolDef(["space_download"], "file", "从资料空间下载", "space"),
  toolDef(["space_download_url"], "file", "生成资料空间下载链接", "space"),
  toolDef(["space_upload"], "file", "上传到资料空间", "space"),
  toolDef(["space_mkdir"], "file", "在资料空间新建文件夹", "space"),
  toolDef(["space_move"], "file", "移动资料空间文件", "space"),
  toolDef(["space_rename"], "file", "重命名资料空间文件", "space"),
  toolDef(["space_delete"], "file", "删除资料空间文件", "space"),
  toolDef(["space_quota"], "file", "查看资料空间容量", "space"),
  toolDef(["space_favorite"], "file", "更新资料空间收藏", "space"),
  toolDef(["bunny_task_space_list"], "file", "查看任务空间", "space"),
  toolDef(["bunny_task_space_get"], "file", "查看任务空间", "space"),
  toolDef([
    "matrix_web_search",
    "connector__matrix__web_search",
    "connector__matrix__matrix_web_search",
    "mcp__matrix__web_search",
    "mcp__matrix__matrix_web_search",
  ], "web", "网页搜索", "web"),
  toolDef([
    "matrix_extract_content_from_websites",
    "connector__matrix__extract_content_from_websites",
    "connector__matrix__matrix_extract_content_from_websites",
    "mcp__matrix__extract_content_from_websites",
    "mcp__matrix__matrix_extract_content_from_websites",
  ], "web", "网页抓取", "web"),
  toolDef([
    "matrix_get_asset_url",
    "connector__matrix__get_asset_url",
    "matrix_get_upload_url",
    "connector__matrix__get_upload_url",
    "matrix_upload_temp_url",
    "connector__matrix__upload_temp_url",
  ], "file", "交付文件", "file"),
  ...mediaDefinitions(),
];

function buildToolAliasMap(
  definitions: readonly WebuiToolDefinition[],
): Map<string, WebuiToolDefinition> {
  const byAlias = new Map<string, WebuiToolDefinition>();
  for (const definition of definitions) {
    for (const alias of definition.aliases) {
      const normalized = normalizeToolName(alias);
      if (!normalized) throw new Error("WebUI tool alias must not be empty");
      const existing = byAlias.get(normalized);
      if (existing) throw new Error(`Duplicate WebUI tool alias: ${alias}`);
      byAlias.set(normalized, definition);
    }
  }
  return byAlias;
}

export const WEBUI_TOOL_DEFINITIONS: readonly WebuiToolDefinition[] = TOOL_DEFINITIONS;
const TOOL_DEFINITION_BY_ALIAS = buildToolAliasMap(TOOL_DEFINITIONS);

function isImagePathTool(tool: Record<string, unknown>, normalized: string): boolean {
  if (normalized !== "read" && normalized !== "read_file") return false;
  const args = toolCallArguments(tool);
  if (!args) return false;
  const path = firstString([args], ["file_path", "filePath", "path"]);
  return typeof path === "string" && /\.(?:apng|avif|bmp|gif|heic|heif|ico|jpe?g|png|svg|tiff?|webp)$/iu.test(path);
}

function readableToolName(toolName: string): string {
  const trimmed = toolName.trim();
  if (!trimmed || trimmed.toLowerCase() === "tool") return "工具";
  return trimmed;
}

const SENSITIVE_TOOL_NAMES: ReadonlySet<string> = new Set([
  "secret", "secrets", "get_secret", "set_secret", "secret_get", "secret_set",
  "credential", "credentials", "get_credential", "set_credential",
  "api_key", "apikey", "get_api_key", "set_api_key",
]);

function isSensitiveToolName(normalized: string): boolean {
  if (SENSITIVE_TOOL_NAMES.has(normalized)) return true;
  if (
    normalized.startsWith("secret_") ||
    normalized.startsWith("secrets_") ||
    normalized.startsWith("credential_") ||
    normalized.startsWith("credentials_")
  ) return true;
  return normalized.split(/[_:.]+/u).some((segment) =>
    segment === "secret" || segment === "secrets" || segment === "credential" || segment === "credentials",
  );
}

function memoryOperation(tool: Record<string, unknown>): string | undefined {
  const args = toolCallArguments(tool);
  if (!args) return undefined;
  const value = firstString([args], ["operation", "op"]);
  return value?.toLowerCase();
}

function resolveToolDefinition(
  toolName: string,
  tool: Record<string, unknown>,
): WebuiToolDefinition {
  const normalized = normalizeToolName(toolName);
  if (normalized === "thinking" || normalized === "think" || normalized.includes("thinking")) {
    return toolDef([], "thinking", "思考过程", "tool");
  }
  if (normalized === "memory") {
    const operation = memoryOperation(tool);
    const titles: Readonly<Record<string, string>> = {
      read: "读取记忆",
      search: "搜索记忆",
      append: "保存记忆",
      create: "保存记忆",
      write: "保存记忆",
      edit: "编辑记忆",
      delete: "删除记忆",
    };
    if (operation && operation in titles) {
      return toolDef(
        [],
        operation === "search" ? "search" : operation === "edit" ? "code" : "memory",
        titles[operation]!,
        "memory",
      );
    }
    return TOOL_DEFINITION_BY_ALIAS.get(normalized)!;
  }
  if (normalized === "matrix_mcp") {
    const args = toolCallArguments(tool);
    const action = firstString(args ? [args] : [], ["action"])?.toLowerCase();
    if (action === "list_tools") return toolDef([], "search", "检查可用能力", "media");
    const capability = normalizedAlias(firstString(args ? [args] : [], ["tool"]));
    if (capability) {
      const target = TOOL_DEFINITION_BY_ALIAS.get(capability);
      if (target && isMatrixCapabilityDefinition(target)) return target;
    }
    return TOOL_DEFINITION_BY_ALIAS.get(normalized)!;
  }
  const direct = TOOL_DEFINITION_BY_ALIAS.get(normalized);
  if (direct) {
    if (isImagePathTool(tool, normalized)) return toolDef([], "image", direct.title, direct.kind);
    return direct;
  }
  if (normalized.startsWith("browser_")) return toolDef([], "browser", "浏览器", "browser");
  if (normalized.startsWith("computer_")) return toolDef([], "tool", "电脑操控", "desktop");
  if (normalized.startsWith("cron_")) return toolDef([], "task", "定时任务", "schedule");
  if (normalized.startsWith("session_")) return toolDef([], "bot", "会话", "session");
  if (normalized.startsWith("space_") || normalized.startsWith("bunny_task_space")) {
    return toolDef([], "file", "资料空间", "space");
  }
  if (
    normalized.startsWith("mcp:") || normalized.includes("__mcp__")
  ) {
    const marker = normalized.startsWith("mcp:") ? "mcp:" : "__mcp__";
    const name = normalized.slice(normalized.indexOf(marker) + marker.length);
    return toolDef([], "logo", name ? `MCP: ${name}` : "MCP 工具", "plugin");
  }
  if (normalized.startsWith("mcp__") || normalized.startsWith("connector__"))
    return toolDef([], "logo", "MCP 工具", "plugin");
  return toolDef([], "tool", readableToolName(toolName), "tool");
}

function normalizedAlias(value: string | undefined): string | undefined {
  return value ? normalizeToolName(value) : undefined;
}

const MATRIX_WEB_TITLES = new Set(["网页搜索", "网页抓取", "交付文件"]);

function isMatrixCapabilityDefinition(definition: WebuiToolDefinition): boolean {
  return definition.kind === "media" || MATRIX_WEB_TITLES.has(definition.title);
}

function matrixResourceToolName(
  normalized: string,
  tool: Record<string, unknown>,
): string {
  if (normalized !== "matrix_mcp") return normalized;
  const args = toolCallArguments(tool);
  const capability = normalizedAlias(firstString(args ? [args] : [], ["tool"]));
  if (!capability) return normalized;
  if (capability.includes("web_search")) return "web_search";
  if (capability.includes("extract_content_from_websites")) return "web_fetch";
  if (
    capability.includes("get_asset_url") ||
    capability.includes("get_upload_url") ||
    capability.includes("upload_temp_url")
  ) return "deliver_asset";
  return normalized;
}

function skillNameFromTool(tool: Record<string, unknown>): string | undefined {
  const args = toolCallArguments(tool);
  return args ? firstString([args], SKILL_NAME_KEYS) : undefined;
}

function toolActivityTypeTitle(
  tool: Record<string, unknown>,
  normalized: string,
  definition: WebuiToolDefinition,
): string {
  if (definition.kind === "skill") {
    const skillName = skillNameFromTool(tool);
    return skillName ? `加载技能 ${skillName}` : "加载技能";
  }
  return definition.title;
}

/** Non-empty `description` argument for a tool call, or undefined. The row
 *  can show it as its name while the tool keeps its own display identity. */
export function toolCallDescription(
  tool: Record<string, unknown>,
): string | undefined {
  return nonEmptyString(toolCallArguments(tool)?.description);
}

/** Pretty-printed JSON of the tool input arguments, or the raw string when
 *  the input was passed as a string. */
export function toolCallInputText(
  tool: Record<string, unknown>,
): string | undefined {
  let value: unknown;
  for (const candidate of toolCallArgumentValues(tool)) {
    if (candidate !== undefined && candidate !== null) {
      value = candidate;
      break;
    }
  }
  if (typeof value === "string" && value.trim()) return value;
  if (!value || typeof value !== "object") return undefined;
  try {
    return JSON.stringify(value, null, 2);
  } catch {
    return undefined;
  }
}

/** Normalize the lifecycle vocabulary while accepting runtime spellings. */
export function toolCallStatus(tool: Record<string, unknown>): WebuiToolCallStatus {
  const subagent = subagentExecutionAnnotation(tool);
  if (subagent) return subagentExecutionToolStatus(subagent.status);
  const raw = tool.status ?? tool.tool_call_status ?? tool.toolCallStatus;
  if (typeof raw === "number") {
    // 1/2/3 map to running/completed/error explicitly; Preparing, Prepared and
    // other non-terminal stages fall back to pending.
    switch (raw) {
      case 1: return "running";
      case 2: return "completed";
      case 3: return "error";
      case 4: case 5: return "pending";
      default: return "unknown";
    }
  }
  if (typeof raw !== "string") return "unknown";
  switch (raw.toLowerCase()) {
    case "pending": case "queued": return "pending";
    case "running": case "in_progress": case "in-progress": return "running";
    case "done": case "completed": case "success": case "succeeded": return "completed";
    case "error": case "failed": return "error";
    case "cancelled": case "canceled": case "interrupted": return "cancelled";
    default: return "unknown";
  }
}

export function toolCallStatusLabel(status: WebuiToolCallStatus): string | undefined {
  switch (status) {
    case "pending": return "等待中";
    case "running": return "运行中";
    case "completed": return "已完成";
    case "error": return "失败";
    case "cancelled": return "已取消";
    default: return undefined;
  }
}

// ── Resources ───────────────────────────────────────────────────────────

export type ActivityResource =
  | { readonly kind: "file"; readonly label: string; readonly path: string; readonly lineStart?: number; readonly lineEnd?: number }
  | { readonly kind: "directory"; readonly label: string; readonly path: string }
  | { readonly kind: "diff"; readonly label: string; readonly path: string }
  | { readonly kind: "url"; readonly label: string; readonly url: string }
  | { readonly kind: "session"; readonly label: string; readonly sessionId: string }
  | { readonly kind: "skill"; readonly label: string; readonly name: string }
  | { readonly kind: "plugin"; readonly label: string; readonly id: string }
  | { readonly kind: "plan"; readonly label: string; readonly id: string }
  | { readonly kind: "task"; readonly label: string; readonly id: string }
  | { readonly kind: "goal"; readonly label: string; readonly id: string }
  | { readonly kind: "schedule"; readonly label: string; readonly id: string }
  | { readonly kind: "space"; readonly label: string; readonly id: string }
  | { readonly kind: "miniapp"; readonly label: string; readonly id: string }
  | { readonly kind: "terminal"; readonly label: string; readonly id: string }
  | { readonly kind: "memory"; readonly label: string; readonly id: string }
  | { readonly kind: "browser"; readonly label: string; readonly id: string }
  | { readonly kind: "authorization"; readonly label: string; readonly id: string };

const MAX_RESOURCE_RESULT_CHARS = 64_000;
const MAX_RESOURCE_RECORDS = 32;

function collectResultRecords(
  value: unknown,
  output: Record<string, unknown>[],
  depth = 0,
): void {
  const record = recordValue(value);
  if (!record || depth > 3 || output.length >= MAX_RESOURCE_RECORDS) return;
  output.push(record);
  const nestedKeys = [
    "details", "data", "result", "payload", "output", "meta", "info", "summary",
    "task", "session", "cron", "space", "plugin", "goal", "plan", "browser",
    "terminal", "memory", "file", "artifact", "source", "arguments", "args",
    "programmatic",
  ];
  for (const key of nestedKeys) {
    const nested = recordValue(record[key]);
    if (nested) collectResultRecords(nested, output, depth + 1);
  }
}

const resultRecordCache = new WeakMap<
  Record<string, unknown>,
  Record<string, unknown> | null
>();

function toolResultRecord(
  tool: Record<string, unknown>,
): Record<string, unknown> | undefined {
  if (resultRecordCache.has(tool)) {
    return resultRecordCache.get(tool) ?? undefined;
  }
  const value = toolCallRawResultValue(tool);
  let record: Record<string, unknown> | undefined;
  const direct = recordValue(value);
  if (direct) record = direct;
  else if (typeof value === "string") {
    const trimmed = value.trim();
    if (trimmed && trimmed.length <= MAX_RESOURCE_RESULT_CHARS) {
      try {
        record = recordValue(JSON.parse(trimmed));
      } catch {
        record = undefined;
      }
    }
  }
  resultRecordCache.set(tool, record ?? null);
  return record;
}

function safeHttpUrl(value: string | undefined): string | undefined {
  if (!value) return undefined;
  try {
    const parsed = new URL(value);
    return parsed.protocol === "http:" || parsed.protocol === "https:" ? value : undefined;
  } catch {
    return undefined;
  }
}

function safePath(value: string | undefined): string | undefined {
  if (!value) return undefined;
  if (/^[a-z][a-z0-9+.-]*:\/\//iu.test(value)) return undefined;
  return value;
}

function structuredRecords(
  sources: readonly Record<string, unknown>[],
  arrayKeys: readonly string[],
): Record<string, unknown>[] {
  const result: Record<string, unknown>[] = [];
  for (const source of sources) {
    for (const key of arrayKeys) {
      const value = source[key];
      if (!Array.isArray(value)) continue;
      for (const item of value) {
        const record = recordValue(item);
        if (record) result.push(record);
        else {
          const text = nonEmptyString(item);
          if (text) result.push({ id: text });
        }
      }
    }
  }
  return result;
}

function resourceKey(resource: ActivityResource): string {
  switch (resource.kind) {
    case "file":
      return `file:${resource.path}:${resource.lineStart ?? ""}:${resource.lineEnd ?? ""}`;
    case "directory": return `directory:${resource.path}`;
    case "diff": return `diff:${resource.path}`;
    case "url": return `url:${resource.url}`;
    case "session": return `session:${resource.sessionId}`;
    case "skill": return `skill:${resource.name}`;
    default: return `${resource.kind}:${resource.id}`;
  }
}

function extractToolResources(
  tool: Record<string, unknown>,
  normalized: string,
  definition: WebuiToolDefinition,
): ActivityResource[] {
  // Sensitive tools expose no argument-derived or result-derived resources.
  if (isSensitiveToolName(normalized)) return [];
  const args = toolCallArguments(tool);
  const argSources = args ? [args] : [];
  if (args) {
    for (const key of ["arguments", "args", "input"] as const) {
      const nested = recordValue(args[key]);
      if (nested) argSources.push(nested);
    }
  }
  const resources: ActivityResource[] = [];
  const seen = new Set<string>();
  const add = (resource: ActivityResource): void => {
    const key = resourceKey(resource);
    if (seen.has(key)) return;
    seen.add(key);
    resources.push(resource);
  };
  const addFile = (pathValue: string | undefined, line?: { lineStart?: number; lineEnd?: number }): void => {
    const path = safePath(pathValue);
    if (!path) return;
    add({
      kind: "file",
      label: basenamePath(path),
      path,
      ...(line?.lineStart !== undefined ? { lineStart: line.lineStart } : {}),
      ...(line?.lineEnd !== undefined ? { lineEnd: line.lineEnd } : {}),
    });
  };
  const addDirectory = (pathValue: string | undefined): void => {
    const path = safePath(pathValue);
    if (path) add({ kind: "directory", label: basenamePath(path), path });
  };
  const addDiff = (pathValue: string | undefined): void => {
    const path = safePath(pathValue);
    if (path) add({ kind: "diff", label: basenamePath(path), path });
  };
  const addUrl = (value: string | undefined, label?: string): void => {
    const url = safeHttpUrl(value);
    if (url) add({ kind: "url", label: label ?? url, url });
  };
  const addIdResource = (
    kind: Exclude<ActivityResource["kind"], "file" | "directory" | "diff" | "url" | "session" | "skill">,
    id: string | undefined,
    label: string | undefined,
  ): void => {
    if (id) add({ kind, label: label ?? id, id } as ActivityResource);
  };

  // Skill loads, simple reads and file-edit rows need only their arguments;
  // avoid parsing their result payload for a projection that does not use it.
  if (definition.kind === "skill") {
    const skillName = args ? firstString(argSources, SKILL_NAME_KEYS) : undefined;
    if (skillName) add({ kind: "skill", label: skillName, name: skillName });
    return resources;
  }
  if (normalized === "read" || normalized === "read_file") {
    const rawInput = toolCallInputText(tool)?.trim();
    const path =
      firstString(argSources, ["file_path", "filePath", "path"]) ??
      (rawInput && !rawInput.startsWith("{") && !rawInput.includes("\n")
        ? safePath(rawInput)
        : undefined);
    const start = positiveInteger(args?.start_line ?? args?.startLine ?? args?.lineStart ?? args?.offset);
    const endValue = positiveInteger(args?.end_line ?? args?.endLine ?? args?.lineEnd);
    const limit = positiveInteger(args?.limit);
    const lineEnd = endValue ?? (start !== undefined && limit !== undefined ? start + limit - 1 : undefined);
    addFile(path, {
      ...(start !== undefined ? { lineStart: start } : {}),
      ...(lineEnd !== undefined ? { lineEnd } : {}),
    });
    return resources;
  }
  if (normalized === "ls" || normalized === "list_files") {
    addDirectory(firstString(argSources, ["path", "dir", "directory", "file_path", "filePath"]));
    return resources;
  }
  if (definition.kind === "file-edit" || definition.kind === "file-delete") {
    if (normalized === "delete_file" || definition.kind === "file-delete") return resources;
    addDiff(firstString(argSources, ["file_path", "filePath", "path", "target_file", "targetFile"]));
    return resources;
  }
  if (normalized === "matrix_mcp") {
    const action = firstString(argSources, ["action"])?.toLowerCase();
    if (action === "list_tools") return resources;
  }

  const resultRecord = toolResultRecord(tool);
  const resultSources: Record<string, unknown>[] = [];
  if (resultRecord) collectResultRecords(resultRecord, resultSources);
  const sources = [...argSources, ...resultSources];

  // Space entities must never become local file paths.
  if (normalized.startsWith("space_") || normalized.startsWith("bunny_task_space")) {
    const items = structuredRecords(resultSources, ["items", "entries", "files", "nodes", "spaces"]);
    for (const item of items) {
      const id = firstString([item], ["space_path", "spacePath", "node_id", "nodeId", "id", "space_id", "spaceId"]);
      addIdResource("space", id, firstString([item], ["name", "title", "space_name", "spaceName"]));
    }
    const id = firstString(sources, ["space_path", "spacePath", "node_id", "nodeId", "space_id", "spaceId", "id"]);
    addIdResource("space", id, firstString(sources, ["name", "title", "space_name", "spaceName"]));
    return resources;
  }

  if (normalized.startsWith("cron_") || normalized === "self_reminder") {
    const items = structuredRecords(resultSources, ["items", "entries", "tasks", "schedules"]);
    for (const item of items) {
      const id = firstString([item], ["cron_id", "cronId", "task_id", "taskId", "reminder_id", "reminderId", "id"]);
      addIdResource("schedule", id, firstString([item], ["cron_name", "cronName", "name", "title"]));
    }
    const id = firstString(sources, ["cron_id", "cronId", "task_id", "taskId", "reminder_id", "reminderId", "id"]);
    addIdResource("schedule", id, firstString(sources, ["cron_name", "cronName", "name", "title"]));
    return resources;
  }

  if (normalized.startsWith("session_")) {
    const items = structuredRecords(resultSources, ["sessions", "items", "entries", "results"]);
    for (const item of items) {
      const sessionId = firstString([item], ["session_id", "sessionId", "id"]);
      if (sessionId) add({ kind: "session", label: firstString([item], ["title", "name", "session_title"]) ?? sessionId, sessionId });
    }
    const sessionId = firstString(sources, ["session_id", "sessionId", "id"]);
    if (sessionId) add({ kind: "session", label: firstString(sources, ["title", "name", "session_title"]) ?? sessionId, sessionId });
    return resources;
  }

  if (normalized.startsWith("task") || normalized === "suggest_task") {
    const identity = taskExecutionIdentity(tool);
    const annotation = subagentExecutionAnnotation(tool);
    if (normalized === "task" && (identity.sessionIds.length > 0 || annotation?.facts.length)) {
      const sessionIds = [...identity.sessionIds];
      for (const fact of annotation?.facts ?? []) {
        if (!sessionIds.includes(fact.childSessionId)) sessionIds.push(fact.childSessionId);
      }
      const label =
        firstString(sources, ["agentName", "agent_name", "title", "name"]) ??
        annotation?.facts.find((fact) => fact.agentName)?.agentName;
      for (const sessionId of sessionIds) {
        add({ kind: "session", label: label ?? sessionId, sessionId });
      }
      return resources;
    }
    const items = structuredRecords(resultSources, ["tasks", "items", "entries", "results"]);
    for (const item of items) {
      const id = firstString([item], ["task_id", "taskId", "id"]);
      addIdResource("task", id, firstString([item], ["subject", "title", "name"]));
    }
    const id = firstString(sources, ["task_id", "taskId", "id"]);
    addIdResource("task", id, firstString(sources, ["subject", "title", "name"]));
    if (normalized === "task") {
      const sessionId = firstString(sources, ["sub_session_id", "subSessionId", "session_id", "sessionId"]);
      if (sessionId) add({ kind: "session", label: firstString(sources, ["agentName", "agent_name", "title", "name"]) ?? sessionId, sessionId });
    }
    return resources;
  }

  if (definition.kind === "agent") {
    const sessionId = firstString(sources, ["session_id", "sessionId", "sub_session_id", "subSessionId", "toSession", "to_session", "target_session_id"]);
    if (sessionId) add({ kind: "session", label: firstString(sources, ["agentName", "agent_name", "name", "title", "displayName"]) ?? sessionId, sessionId });
    const taskId = firstString(sources, ["task_id", "taskId"]);
    addIdResource("task", taskId, firstString(sources, ["subject", "title", "name"]));
    return resources;
  }

  if (normalized === "create_goal" || normalized === "update_goal" || normalized === "get_goal") {
    const id = firstString(sources, ["goalId", "goal_id", "id"]);
    addIdResource("goal", id, firstString(sources, ["title", "objective", "name", "label"]));
    return resources;
  }

  if (normalized === "update_plan" || normalized === "exitplanmode") {
    const id = firstString(sources, ["planId", "plan_id", "id"]);
    addIdResource("plan", id, firstString(sources, ["title", "name", "label"]));
    return resources;
  }

  if (normalized === "search_plugins" || normalized === "request_plugin") {
    const items = structuredRecords(resultSources, ["plugins", "results", "items", "entries"]);
    for (const item of items) {
      const id = firstString([item], ["pluginName", "plugin_name", "pluginId", "plugin_id", "id"]);
      addIdResource("plugin", id, firstString([item], ["displayName", "display_name", "name", "title"]));
    }
    const id = firstString(sources, ["pluginName", "plugin_name", "pluginId", "plugin_id", "id"]);
    addIdResource("plugin", id, firstString(sources, ["displayName", "display_name", "name", "title"]));
    return resources;
  }

  if (normalized === "miniapp") {
    const id = firstString(sources, ["miniappId", "miniapp_id", "appId", "app_id", "id"]);
    addIdResource("miniapp", id, firstString(sources, ["displayName", "name", "title"]));
    return resources;
  }

  if (definition.kind === "memory") {
    const id = firstString(sources, ["memoryId", "memory_id", "topicName", "topic_name", "target", "id"]);
    const label = firstString(sources, ["title", "name", "topicName", "topic_name", "description", "target"]);
    addIdResource("memory", id, label);
    return resources;
  }

  if (normalized === "find" || normalized === "glob" || normalized === "find_files" || normalized === "findfiles" || normalized === "finding_files" || normalized === "found_files" || normalized === "查找文件") {
    const items = structuredRecords(resultSources, ["files", "filenames", "matches", "counts", "entries", "paths", "items", "results"]);
    for (const item of items) {
      const path = firstString([item], ["path", "file_path", "filePath", "file", "id"]);
      const line = positiveInteger(item.line ?? item.lineNumber ?? item.line_number);
      addFile(path, line !== undefined ? { lineStart: line, lineEnd: line } : undefined);
    }
    if (resources.length === 0) addDirectory(firstString(sources, ["path", "dir", "directory"]));
    return resources;
  }

  if (normalized === "grep" || normalized === "search" || normalized === "workspace_semantic_search") {
    const items = structuredRecords(resultSources, ["files", "filenames", "matches", "counts", "entries", "paths", "items", "results"]);
    for (const item of items) {
      const path = firstString([item], ["path", "file_path", "filePath", "file", "id"]);
      const line = positiveInteger(item.line ?? item.lineNumber ?? item.line_number);
      addFile(path, line !== undefined ? { lineStart: line, lineEnd: line } : undefined);
    }
    return resources;
  }

  if (normalized === "code_review") {
    const items = structuredRecords(resultSources, ["files", "results", "items", "entries"]);
    for (const item of items) addDiff(firstString([item], ["path", "file", "file_path", "filePath"]));
    return resources;
  }

  if (normalized === "deliver_asset" || normalized === "archon.asset.deliver" || definition.kind === "media") {
    collectMediaResources(sources, resultSources, addFile, addUrl);
    if (resources.length > 0) return resources;
    if (normalized === "view_image" || normalized === "read_image") {
      addFile(firstString(sources, ["file_path", "filePath", "path", "image_path", "imagePath"]));
    }
    return resources;
  }

  if (normalized === "web" || normalized === "webfetch" || normalized === "web_fetch" || normalized === "web_view" || normalized === "matrix_extract_content_from_websites") {
    addUrl(firstString(sources, ["url", "final_url", "finalUrl", "site_url", "siteUrl", "href", "link"]));
    return resources;
  }

  if (normalized === "web_search" || normalized === "matrix_web_search") {
    collectUrlResources(sources, resultSources, addUrl);
    return resources;
  }

  if (normalized === "website_deploy") {
    addUrl(firstString(sources, ["deployUrl", "deploy_url", "siteUrl", "site_url", "url", "final_url", "finalUrl", "href", "link"]));
    return resources;
  }

  if (definition.kind === "browser") {
    collectUrlResources(sources, resultSources, addUrl);
    const browserId = firstString(sources, ["browserId", "browser_id", "targetId", "target_id", "pageId", "page_id"]);
    addIdResource("browser", browserId, firstString(sources, ["title", "name", "url"]));
    return resources;
  }

  if (definition.kind === "desktop") {
    for (const item of structuredRecords(resultSources, ["items", "results", "entries"])) {
      addFile(firstString([item], ["screenshot_path", "screenshotPath", "image_path", "imagePath", "path"]));
    }
    addFile(firstString(sources, ["screenshot_path", "screenshotPath", "image_path", "imagePath"]));
    return resources;
  }

  // Generic terminal id only comes from real data fields, never a command string.
  if (definition.kind === "command") {
    const terminalId = firstString(sources, ["terminal_id", "terminalId", "pty_id", "ptyId"]);
    addIdResource("terminal", terminalId, firstString(sources, ["title", "name"]));
    return resources;
  }

  return resources;
}

function collectMediaResources(
  sources: readonly Record<string, unknown>[],
  resultSources: readonly Record<string, unknown>[],
  addFile: (path: string | undefined) => void,
  addUrl: (value: string | undefined, label?: string) => void,
): void {
  const pathKeys = [
    "output_path", "outputPath", "image_path", "imagePath", "video_path", "videoPath",
    "audio_path", "audioPath", "saved_path", "savedPath", "file_path", "filePath",
    "path", "local_path", "localPath", "artifact_path", "artifactPath",
  ];
  for (const source of sources) addFile(firstString([source], pathKeys));
  for (const record of structuredRecords(resultSources, ["outputs", "files", "filenames", "artifacts", "images", "videos", "audios", "results", "items", "entries"])) {
    addFile(firstString([record], pathKeys));
    addUrl(firstString([record], ["url", "downloadUrl", "download_url", "fileUrl", "file_url"]), firstString([record], ["title", "name"]));
  }
  addUrl(firstString(sources, ["url", "downloadUrl", "download_url", "fileUrl", "file_url"]));
}

function collectUrlResources(
  sources: readonly Record<string, unknown>[],
  resultSources: readonly Record<string, unknown>[],
  addUrl: (value: string | undefined, label?: string) => void,
): void {
  const urlKeys = ["url", "link", "href", "sourceUrl", "source_url", "finalUrl", "final_url"];
  for (const source of sources) addUrl(firstString([source], urlKeys), firstString([source], ["title", "name"]));
  const items = structuredRecords(resultSources, ["urls", "links", "results", "sources", "citations", "items", "entries"]);
  for (const item of items) {
    const url = firstString([item], urlKeys);
    addUrl(url, firstString([item], ["title", "name", "label", "snippet"]));
  }
  // A plain URL list can also be an array of strings under a structured key.
  for (const source of sources) {
    for (const key of ["urls", "links", "results", "sources", "citations"] as const) {
      const value = source[key];
      if (!Array.isArray(value)) continue;
      for (const item of value) {
        if (typeof item === "string") addUrl(item);
      }
    }
  }
}

export interface ToolActivity {
  readonly id: string;
  readonly kind: string;
  readonly toolName: string;
  readonly title: string;
  readonly typeTitle: string;
  readonly icon: WebuiToolIcon;
  readonly status: WebuiToolCallStatus;
  readonly sensitive: boolean;
  readonly subagent?: {
    readonly status: WebuiSubagentExecutionStatus;
    readonly childSessionIds: readonly string[];
  };
  readonly resource?: ActivityResource;
  readonly resources?: readonly ActivityResource[];
}

/** Project one raw tool call into the single row model. PTC-specific title is
 *  passed by the composition layer so this module never imports PTC. */
export function projectToolActivity(
  tool: Record<string, unknown>,
  fallbackId: string,
  ptcTitle?: string,
): ToolActivity {
  const toolName = toolCallName(tool);
  const normalized = normalizeToolName(toolName);
  const definition = resolveToolDefinition(toolName, tool);
  const typeTitle = toolActivityTypeTitle(tool, normalized, definition);
  const sensitive = isSensitiveToolName(normalized);
  const description = sensitive ? undefined : toolCallDescription(tool);
  const title = description ??
    (definition.kind === "skill"
      ? definition.title
      : nonEmptyString(ptcTitle) ?? typeTitle);
  const resources = extractToolResources(
    tool,
    matrixResourceToolName(normalized, tool),
    definition,
  );
  const resource = resources.length === 1 ? resources[0] : undefined;
  const id = toolCallId(tool) ?? fallbackId;
  const subagent = subagentExecutionAnnotation(tool);
  return {
    id,
    kind: definition.kind,
    toolName,
    title,
    typeTitle,
    icon: definition.icon,
    status: toolCallStatus(tool),
    sensitive,
    ...(subagent
      ? {
          subagent: {
            status: subagent.status,
            childSessionIds: [...new Set(subagent.facts.map((fact) => fact.childSessionId))],
          },
        }
      : {}),
    ...(resource ? { resource } : {}),
    ...(resources.length > 0 ? { resources } : {}),
  };
}

const EDIT_TOOL_KINDS = new Set(["file-edit"]);

/** True when the tool mutates a file through the edit/write family. */
export function isWebuiEditTool(tool: Record<string, unknown>): boolean {
  const toolName = toolCallName(tool);
  const normalized = normalizeToolName(toolName);
  if (normalized === "delete_file") return false;
  return EDIT_TOOL_KINDS.has(resolveToolDefinition(toolName, tool).kind);
}

/** Best-effort file name + `+N/-N` stat for an edit tool, derived from the
 *  tool input and result. Used to populate the fallback diff card when the
 *  authoritative diff facade is unavailable. */
export function webuiEditFileStat(tool: Record<string, unknown>): {
  readonly name?: string;
  readonly added: number;
  readonly deleted: number;
} {
  const args = toolCallArguments(tool);
  const path =
    firstString(args ? [args] : [], ["file_path", "filePath", "path", "file"]) ??
    (() => {
      const input = toolCallInputText(tool) ?? "";
      return /^[\w./~-]+\.[\w]+$/u.test(input.trim()) ? input.trim() : undefined;
    })();
  const name = path ? basenamePath(path) : undefined;
  const result = toolCallResultText(tool) ?? "";
  let added = 0;
  let deleted = 0;
  for (const line of result.split("\n")) {
    if (line.startsWith("+++") || line.startsWith("---")) continue;
    if (line.startsWith("+")) added += 1;
    else if (line.startsWith("-")) deleted += 1;
  }
  return { ...(name ? { name } : {}), added, deleted };
}

function isHiddenPtcParent(tool: Record<string, unknown>): boolean {
  if (!isPtcOuterCall(tool)) return false;
  return toolCallStatus(tool) !== "error" && toolCallErrorText(tool) === undefined;
}

/** Summary label for the activity-group header. Picks one of the
 *  Chinese-phrased headers based on what the visible tools in the group are
 *  doing, counting real call ids once and excluding hidden PTC parents. */
export function webuiActivitySummary(
  tools: readonly Record<string, unknown>[],
): string {
  const seenCallIds = new Set<string>();
  const buckets = new Map<ToolStatsKind, { count: number; files?: Set<string> }>();
  for (const [index, tool] of tools.entries()) {
    if (isHiddenPtcParent(tool)) continue;
    const callId = toolCallId(tool);
    if (callId) {
      if (seenCallIds.has(callId)) continue;
      seenCallIds.add(callId);
    }
    const kind = resolveToolDefinition(toolCallName(tool), tool).kind;
    const bucket = buckets.get(kind) ?? { count: 0 };
    if (kind === "file" || kind === "file-edit" || kind === "file-delete") {
      bucket.files ??= new Set<string>();
      const args = toolCallArguments(tool);
      let path = firstString(args ? [args] : [], ["file_path", "filePath", "path", "target_file", "targetFile"]);
      if (!path && kind === "file") {
        const rawInput = toolCallInputText(tool)?.trim();
        if (rawInput && !rawInput.startsWith("{") && !rawInput.includes("\n"))
          path = safePath(rawInput);
      }
      bucket.files.add(path ?? `#${index}`);
    } else {
      bucket.count += 1;
    }
    buckets.set(kind, bucket);
  }
  if (buckets.size === 0) return "执行 0 个操作";
  const parts: string[] = [];
  for (const [kind, bucket] of buckets) {
    const count = bucket.files?.size ?? bucket.count;
    parts.push(activityKindPhrase(kind, count));
  }
  if (parts.length > 4) {
    return `${parts.slice(0, 3).join("，")}等 ${parts.length} 类操作`;
  }
  return parts.join("，");
}

function activityKindPhrase(kind: ToolStatsKind, count: number): string {
  switch (kind) {
    case "command": return `执行 ${count} 条命令`;
    case "file": return `查看 ${count} 个文件`;
    case "file-edit": return `修改 ${count} 个文件`;
    case "file-delete": return `删除 ${count} 个文件`;
    case "find": return `查找 ${count} 次`;
    case "search": return `搜索 ${count} 次`;
    case "skill": return `加载 ${count} 个技能`;
    case "plugin": return `调用 ${count} 次插件工具`;
    case "ptc": return `运行 ${count} 个程序`;
    case "web": return `查看 ${count} 个网页`;
    case "browser": return `操作浏览器 ${count} 次`;
    case "media": return `处理 ${count} 个媒体`;
    case "agent": return `调用 Agent ${count} 次`;
    case "task": return `处理 ${count} 个任务`;
    case "goal": return `操作目标 ${count} 次`;
    case "interaction": return `处理 ${count} 次交互`;
    case "memory": return `操作记忆 ${count} 次`;
    case "session": return `处理 ${count} 个会话`;
    case "schedule": return `处理 ${count} 个定时任务`;
    case "space": return `操作资料空间 ${count} 次`;
    case "desktop": return `操作桌面 ${count} 次`;
    case "miniapp": return `操作轻应用 ${count} 次`;
    case "tool": return `执行 ${count} 个操作`;
    default: return `执行 ${count} 个操作`;
  }
}
