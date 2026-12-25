import { describe, expect, it } from "vitest";
import {
  projectReplyMessageParts,
  stripReplyQuestionnaireResponse,
} from "../../src/client/features/reply-stream/projection/message-blocks.js";
import { projectReplyMessage } from "../../src/client/features/reply-stream/projection/message-blocks.js";
import { groupReplyTranscriptItems } from "../../src/client/features/reply-stream/projection/reply-blocks.js";
import {
  projectToolActivity,
  toolCallDescription,
  toolCallId,
  toolCallInputText,
  toolCallStatus,
  toolCallStatusLabel,
  webuiActivitySummary,
  WEBUI_TOOL_DEFINITIONS,
} from "../../src/client/features/reply-stream/projection/tool-blocks.js";

describe("message parts projection", () => {
  it("normalizes tool lifecycle states without inventing completion", () => {
    expect(toolCallStatus({ status: "pending" })).toBe("pending");
    expect(toolCallStatus({ status: "running" })).toBe("running");
    expect(toolCallStatus({ status: "done" })).toBe("completed");
    expect(toolCallStatus({ status: "failed" })).toBe("error");
    expect(toolCallStatus({ status: "interrupted" })).toBe("cancelled");
    expect(toolCallStatus({ tool_call_status: 1 })).toBe("running");
    expect(toolCallStatus({ tool_call_status: 2 })).toBe("completed");
    expect(toolCallStatus({ tool_call_status: 3 })).toBe("error");
    expect(toolCallStatus({ tool_call_status: 4 })).toBe("pending");
    expect(toolCallStatus({ tool_call_status: 5 })).toBe("pending");
    expect(toolCallStatus({ tool_call_status: 6 })).toBe("unknown");
    expect(toolCallStatus({ status: "future-state" })).toBe("unknown");
    expect(toolCallStatusLabel("unknown")).toBeUndefined();
  });

  it("keeps the labels for the supported tool categories", () => {
    const typeTitle = (tool: Record<string, unknown>) => projectToolActivity(tool, "fallback").typeTitle;
    expect(typeTitle({ name: "bash" })).toBe("终端");
    expect(typeTitle({ name: "read_file" })).toBe("读取文件");
    expect(typeTitle({ name: "edit_file" })).toBe("编辑文件");
    expect(typeTitle({ name: "web_fetch" })).toBe("网页抓取");
    expect(typeTitle({ name: "my_tool" })).toBe("my_tool");
    expect(typeTitle({ name: "website_deploy" })).toBe("部署网站");
    expect(typeTitle({ name: "task_query" })).toBe("查询任务进度");
    expect(typeTitle({ name: "create_goal" })).toBe("创建目标");
  });

  it("renders skill loads as their own labeled row across recognized names and argument spellings", () => {
    const typeTitle = (tool: Record<string, unknown>) => projectToolActivity(tool, "fallback").typeTitle;
    expect(typeTitle({ tool_call_name: "skill", tool_call_args: JSON.stringify({ name: "code-review" }) })).toBe("加载技能 code-review");
    expect(typeTitle({ toolCallName: "read_skill", input: { skillName: "browser" } })).toBe("加载技能 browser");
    expect(typeTitle({ name: "read_skill_file", args: { skill_name: "docs" } })).toBe("加载技能 docs");
    expect(typeTitle({ name: "skill", input: { skill: "deploy" } })).toBe("加载技能 deploy");
    expect(typeTitle({ name: "skill", input: { name: "  check  " } })).toBe("加载技能 check");
    expect(typeTitle({ name: "skill", input: { name: "" } })).toBe("加载技能");
    expect(typeTitle({ name: "skill" })).toBe("加载技能");
  });

  it("keeps skill identity separate from description and from ordinary file reads", () => {
    const skill = {
      tool_name: "read_skill_file",
      tool_call_args: JSON.stringify({ name: "code-review", description: "Review diff" }),
    };
    expect(projectToolActivity(skill, "fallback").typeTitle).toBe("加载技能 code-review");
    expect(projectToolActivity(skill, "fallback").icon).toBe("skill");
    expect(toolCallDescription(skill)).toBe("Review diff");

    const read = {
      tool_name: "read",
      tool_call_args: JSON.stringify({ path: "README.md", description: "Read skill" }),
    };
    expect(projectToolActivity(read, "fallback").typeTitle).toBe("读取文件");
    expect(projectToolActivity(read, "fallback").icon).toBe("file");
    expect(toolCallDescription(read)).toBe("Read skill");
  });

  it("reads the non-empty description argument from object or JSON tool input", () => {
    expect(toolCallDescription({ name: "bash", input: { description: "  List files  " } })).toBe("List files");
    expect(toolCallDescription({ tool_call_name: "bash", tool_call_args: JSON.stringify({ description: "Run tests" }) })).toBe("Run tests");
    expect(toolCallDescription({ name: "bash", toolCallArgs: { description: "   " } })).toBeUndefined();
    expect(toolCallDescription({ name: "bash", input: { description: 42 } })).toBeUndefined();
    expect(toolCallDescription({ name: "bash", input: "echo hi" })).toBeUndefined();
    expect(toolCallDescription({ name: "bash", description: "Tool definition" })).toBeUndefined();
  });

  it("shares argument candidates while keeping raw input and read-path fallbacks", () => {
    expect(toolCallInputText({ tool_call_name: "bash", tool_call_args: "echo hi" })).toBe("echo hi");
    expect(projectToolActivity({ tool_name: "read", tool_call_args: "README.md" }, "fallback").resource).toEqual({
      kind: "file", label: "README.md", path: "README.md",
    });
    expect(projectToolActivity({ tool_name: "read_file", input: JSON.stringify({ file_path: "/tmp/a.ts" }) }, "fallback").resource).toEqual({
      kind: "file", label: "a.ts", path: "/tmp/a.ts",
    });
    expect(projectToolActivity({ tool_name: "read_skill_file", tool_call_args: JSON.stringify({ path: "/skills/code-review/SKILL.md" }) }, "fallback").resource).toBeUndefined();
  });

  it("maps every declared tool alias to its icon and keeps dynamic recognition", () => {
    const normalizedAliases = WEBUI_TOOL_DEFINITIONS.flatMap((definition) =>
      definition.aliases.map((alias) => alias.trim().toLowerCase().replace(/[\s-]+/gu, "_")),
    );
    expect(new Set(normalizedAliases).size).toBe(normalizedAliases.length);
    for (const definition of WEBUI_TOOL_DEFINITIONS) {
      for (const alias of definition.aliases) {
        const activity = projectToolActivity({ name: alias }, `fallback-${alias}`);
        expect(activity.icon).toBe(definition.icon);
        expect(activity.kind).toBe(definition.kind);
        expect(activity.typeTitle).toBe(definition.kind === "skill" ? "加载技能" : definition.title);
      }
    }
    const icon = (tool: Record<string, unknown>) => projectToolActivity(tool, "fallback").icon;
    expect(icon({ name: "bash" })).toBe("command");
    expect(icon({ name: "find" })).toBe("search");
    expect(icon({ name: "read" })).toBe("file");
    expect(icon({ name: "write" })).toBe("code");
    expect(icon({ name: "browser_navigate" })).toBe("browser");
    expect(icon({ name: "computer_click" })).toBe("tool");
    expect(icon({ name: "mcp:external-tool" })).toBe("logo");
    expect(icon({ name: "read_file", input: { path: "image.png" } })).toBe("image");
    expect(icon({ name: "read_skill_file", input: { path: "SKILL.md" } })).toBe("skill");
    expect(icon({ name: "some_unknown_tool" })).toBe("tool");
  });

  it("keeps thinking, text, and tool calls in order", () => {
    const tool = { id: "tool-1", name: "bash" };
    expect(
      projectReplyMessageParts({
        msgId: "m1",
        thinkingContent: "先想",
        msgContent: "结果",
        toolCalls: [tool],
      }),
    ).toEqual([
      { id: "thinking", partId: "thinking", type: "thinking", content: "先想" },
      { id: "text", partId: "text", type: "text", content: "结果" },
      { id: "tool-1", partId: "tool-1", type: "tool_call", toolCall: tool },
    ]);
  });

  it("projects standalone media tags instead of showing their raw XML", () => {
    const parts = projectReplyMessageParts({
      msgId: "standalone-media",
      msgContent: '生成结果：<media type="png" src="/workspace/chart.png" caption="图表" /> 已完成。',
    });

    expect(parts.map((part) => part.type)).toEqual(["text", "asset_list"]);
    const text = parts.find((part) => part.type === "text");
    expect(text?.type === "text" ? text.content : "").toBe("生成结果： 已完成。");
    const assets = parts.find((part) => part.type === "asset_list");
    expect(assets?.type === "asset_list" ? assets.assets : []).toEqual([
      { src: "/workspace/chart.png", name: "图表", mediaType: "png", caption: "图表" },
    ]);
  });

  it("holds incomplete asset parts until the whole container arrives and preserves surrounding links", () => {
    const lead = "查看 [文档](https://example.org)。";
    const asset = '<deliver-assets><media src="report.md" /></deliver-assets>';
    const project = (content: string) => projectReplyMessageParts({
      msgId: "reply",
      msgContent: content,
      parts: [{ type: "text", id: "answer", content }],
    }, true);
    for (let i = 1; i < asset.length; i += 1) {
      expect(project(lead + asset.slice(0, i))).toEqual([{ type: "text", id: "answer", partId: "answer", content: lead }]);
    }
    expect(project(lead + asset + "结束。")).toMatchObject([
      { type: "text", content: lead + "结束。" },
      { type: "asset_list", assets: [{ src: "report.md" }] },
    ]);
  });

  it("keeps literal examples and restores ambiguous prefixes when the same message settles", () => {
    const asset = '<deliver-assets><media src="report.md" /></deliver-assets>';
    const code = "示例 " + "`" + asset + "`\n```html\n" + asset + "\n```";
    const message = { msgId: "reply", msgContent: code + "\n" + asset + "<del" };
    expect(projectReplyMessage(message, true)).toMatchObject([
      { kind: "assistant", text: code }, { activityType: "asset_list" },
    ]);
    expect(projectReplyMessage(message)).toMatchObject([
      { kind: "assistant", text: code + "\n<del" }, { activityType: "asset_list" },
    ]);
  });

  it("does not project media nested in a delivered-assets container twice", () => {
    const parts = projectReplyMessageParts({
      msgId: "nested-media",
      msgContent: '<deliver-assets><media type="md" src="result.md" /></deliver-assets>',
    });

    expect(parts).toHaveLength(1);
    expect(parts[0]).toMatchObject({
      type: "asset_list",
      assets: [{ src: "result.md", name: "result.md", mediaType: "md" }],
    });
  });

  it("preserves parts order for thinking, delegation, tools, and final text", () => {
    const parts = projectReplyMessageParts({
      msgId: "ordered",
      parts: [
        { id: "think", type: "thinking", content: "Reasoning" },
        { id: "delegate", type: "delegation", message: { fromAgent: "main", toAgent: "reviewer", content: "Check this" } },
        { id: "tool", type: "tool_call", tool_call: { name: "bash", status: "running" } },
        { id: "answer", type: "text", content: "Finished" },
        null as unknown as Record<string, unknown>,
      ],
    });
    expect(parts.map((part) => part.type)).toEqual(["thinking", "delegation", "tool_call", "text"]);
    expect(parts[1]).toMatchObject({ type: "delegation", message: { toAgent: "reviewer" } });
  });

  it("expands delegation parts arrays in their source order", () => {
    const parts = projectReplyMessageParts({
      msgId: "delegation-array",
      parts: [{
        id: "delegation-batch",
        type: "delegation",
        delegations: [
          { fromAgent: "main", toAgent: "reviewer", content: "Review" },
          { fromAgent: "main", toAgent: "tester", content: "Test" },
        ],
      }],
    });
    expect(parts).toEqual([
      { id: "delegation-batch-0", partId: "delegation-batch-0", type: "delegation", message: { fromAgent: "main", toAgent: "reviewer", content: "Review" } },
      { id: "delegation-batch-1", partId: "delegation-batch-1", type: "delegation", message: { fromAgent: "main", toAgent: "tester", content: "Test" } },
    ]);
  });

  it("groups messages from one turn into one reply row in source order", () => {
    const groups = groupReplyTranscriptItems([
      ...projectReplyMessage({ msgId: "m1", turnId: "turn-1", msgContent: "第一段" }),
      ...projectReplyMessage({ msgId: "m2", turnId: "turn-1", msgContent: "第二段" }),
    ]);
    expect(groups).toHaveLength(1);
    expect(groups[0]?.items.map((item) => item.kind === "assistant" ? item.text : undefined)).toEqual([
      "第一段",
      "第二段",
    ]);
    expect(groups[0]?.items.map((item) => item.messageId)).toEqual(["m1", "m2"]);
  });

  it("projects session.spawned and communication/delegation events", () => {
    const parts = projectReplyMessageParts({
      msgId: "event-1",
      communicationInfosJson: JSON.stringify([
        {
          eventType: "session.spawned",
          data: { sessionId: "child-1", agentName: "reviewer", title: "Review" },
        },
        {
          eventType: "communication.message",
          data: { fromAgent: "main", toAgent: "reviewer", content: "请检查" },
        },
      ]),
    });
    expect(parts).toEqual([
      {
        id: "agent-joined-event-1",
        partId: "event-1-comm-0",
        type: "agent_joined",
        agent: { sessionId: "child-1", agentName: "reviewer", title: "Review" },
      },
      {
        id: "delegation-event-1",
        partId: "event-1-comm-1",
        type: "delegation",
        message: { fromAgent: "main", toAgent: "reviewer", content: "请检查" },
      },
    ]);
  });

  it("starts a new group when a user line separates assistant replies", () => {
    expect(
      groupReplyTranscriptItems([
        ...projectReplyMessage({ msgId: "m1", role: "assistant", msgContent: "one" }),
        ...projectReplyMessage({ msgId: "m2", role: "user", msgContent: "two" }),
      ]),
    ).toHaveLength(2);
  });

  it("strips a real questionnaire-response XML block and surfaces its trailing Q/A", () => {
    const fullText = [
      "<questionnaire-response>",
      "  <requestId>q-42</requestId>",
      "  <schemaVersion>1</schemaVersion>",
      "  <submittedAt>2026-09-23T19:00:00.000Z</submittedAt>",
      "  <mode>feature-enable</mode>",
      "  <responseSource>user</responseSource>",
      "  <answers>",
      "    <answer>",
      "      <stepId>step-goal</stepId>",
      "      <selectedOptions>",
      "        <item>opt-do-something</item>",
      "      </selectedOptions>",
      "    </answer>",
      "  </answers>",
      "</questionnaire-response>",
      "",
      "Q: 现在想做什么？  ",
      "A: 做点实际的事",
    ].join("\n");

    const stripped = stripReplyQuestionnaireResponse(fullText);
    expect(stripped.content).toBe("Q: 现在想做什么？  \nA: 做点实际的事");
    expect(stripped.questionnaire).toEqual({
      requestId: "q-42",
      schemaVersion: "1",
      submittedAt: "2026-09-23T19:00:00.000Z",
      mode: "feature-enable",
      source: "user",
      answers: [
        { question: "现在想做什么？", labels: ["做点实际的事"] },
      ],
    });
    // The card must never expose raw XML markup in the projected text.
    expect(stripped.content).not.toContain("<questionnaire-response");
    expect(stripped.questionnaire).toBeDefined();
  });

  it("falls back to the XML answer step ids when no trailing Q/A lines exist", () => {
    const xmlOnly = [
      "<questionnaire-response>",
      "  <requestId>q-99</requestId>",
      "  <answers>",
      "    <answer><stepId>step-goal</stepId><selectedOptions><item>opt-do-something</item></selectedOptions></answer>",
      "    <answer><stepId>step-format</stepId><selectedOther>true</selectedOther><otherText>plain text</otherText></answer>",
      "  </answers>",
      "</questionnaire-response>",
    ].join("\n");
    const stripped = stripReplyQuestionnaireResponse(xmlOnly);
    expect(stripped.content).toBe("");
    expect(stripped.questionnaire?.answers).toEqual([
      { question: "step-goal", labels: ["opt-do-something"] },
      { question: "step-format", labels: ["其他: plain text"] },
    ]);
  });

  it("emits a questionnaire_response part from projectReplyMessageParts", () => {
    const fullText = [
      "<questionnaire-response>",
      "  <requestId>q-1</requestId>",
      "</questionnaire-response>",
      "",
      "Q: 现在想做什么？  ",
      "A: 做点实际的事",
    ].join("\n");
    const parts = projectReplyMessageParts({
      msgId: "user-msg",
      role: "user",
      msgContent: fullText,
    });
    const textPart = parts.find((p) => p.type === "text");
    const questionnairePart = parts.find((p) => p.type === "questionnaire_response");
    expect(textPart?.type === "text" && textPart.content).toBe("Q: 现在想做什么？  \nA: 做点实际的事");
    expect(questionnairePart?.type).toBe("questionnaire_response");
    if (questionnairePart?.type === "questionnaire_response") {
      expect(questionnairePart.summary.requestId).toBe("q-1");
      expect(questionnairePart.summary.answers[0]?.question).toBe("现在想做什么？");
      expect(questionnairePart.summary.answers[0]?.labels).toEqual(["做点实际的事"]);
    }
  });

  it("parses communication-info answers without leaking raw XML", () => {
    const parts = projectReplyMessageParts({
      msgId: "event-1",
      communicationInfosJson: JSON.stringify([
        {
          eventType: "questionnaire.response",
          data: {
            requestId: "q-7",
            schemaVersion: "2",
            mode: "feature-enable",
            answers: [{ label: "opt-yes" }, { label: "opt-no" }],
          },
        },
      ]),
    });
    const questionnairePart = parts.find((p) => p.type === "questionnaire_response");
    expect(questionnairePart?.type).toBe("questionnaire_response");
    if (questionnairePart?.type === "questionnaire_response") {
      expect(questionnairePart.summary.requestId).toBe("q-7");
      expect(questionnairePart.summary.schemaVersion).toBe("2");
      expect(questionnairePart.summary.mode).toBe("feature-enable");
      expect(questionnairePart.summary.answers[0]?.labels).toEqual(["opt-yes", "opt-no"]);
    }
  });

  it("projects path tags as linkable path text and hides video option metadata", () => {
    const content = [
      "已生成文件：<path>src/components/Map View.tsx</path>",
      "<video-generation-options><duration>5</duration><ratio>16:9</ratio></video-generation-options>",
    ].join("\n");
    const parts = projectReplyMessageParts({ msgId: "path-message", msgContent: content });
    expect(parts).toEqual([
      { id: "text", partId: "text", type: "text", content: "已生成文件：src/components/Map View.tsx" },
    ]);
  });

  it("runs special-message projection inside explicit text parts", () => {
    const parts = projectReplyMessageParts({
      msgId: "explicit-special",
      parts: [{
        id: "body",
        type: "text",
        content: [
          "已生成文件：<asset-path>src/result.svg</asset-path>",
          "<system-reminder>internal payload</system-reminder>",
          "<mavis-thinking>检查文件输出</mavis-thinking>",
        ].join("\n"),
      }],
    });
    expect(parts).toEqual([
      { id: "mavis-thinking-explicit-special-body-0", partId: "mavis-thinking-explicit-special-body-0", type: "thinking", content: "检查文件输出" },
      { id: "body", partId: "body", type: "text", content: "已生成文件：src/result.svg" },
    ]);
    expect(JSON.stringify(parts)).not.toContain("internal payload");
    expect(JSON.stringify(parts)).not.toContain("<asset-path>");
  });

  it("covers the desktop static, dynamic and media tool names in the registry", () => {
    const required = [
      "computer_app_list", "computer_window_list", "computer_display_list",
      "computer_window_set_frame", "computer_desktop_state", "computer_app_launch",
      "computer_app_activate", "computer_app_state", "computer_click", "computer_drag",
      "computer_type", "computer_set_value", "computer_select_text", "computer_key",
      "computer_scroll", "computer_secondary_action", "computer_verify_state",
      "computer_zoom", "computer_batch",
      "bash", "python", "python3", "shell", "command", "terminal",
      "skill", "read_skill", "read_skill_file", "read", "read_file", "ls",
      "find", "glob", "read_mcp_resource", "list_mcp_resources",
      "list_mcp_resource_templates", "write", "write_file", "edit", "edit_file",
      "str_replace", "file_edit", "apply_patch", "grep", "search",
      "workspace_semantic_search", "code_review", "team", "miniapp", "secret",
      "web", "webfetch", "web_fetch", "web_search", "website_deploy", "mavis",
      "memory", "memories_search", "memories_read", "memories_add_ad_hoc_note",
      "matrix_mcp", "mcp_call", "archon.mcp.call", "mcp_invoke", "browser",
      "archon.browser.call", "mcp_browser", "browser_open", "deliver_asset",
      "archon.asset.deliver", "archon.communication.send", "parallel",
      "suggest_task", "ask_user", "request_feature_enable", "enterplanmode",
      "task", "task_query", "task_output", "task_stop", "task_append",
      "tool_search", "advisor", "advisor_review", "search_plugins", "request_plugin",
      "update_plan", "exitplanmode", "todo_write", "todowrite", "request_user_input",
      "spawn_agent", "delegate_task", "send_input", "communicate", "wait_agent",
      "resume_agent", "close_agent", "create_goal", "update_goal", "get_goal",
      "cron_create", "cron_read", "cron_update", "cron_delete",
      "session_create", "session_list", "session_get", "session_update", "session_messages",
      "space_list", "space_stat", "space_search", "space_download", "space_download_url",
      "space_upload", "space_mkdir", "space_move", "space_rename", "space_delete",
      "space_quota", "space_favorite", "web_view", "memory_summary_write",
      "images_understand", "describe_image", "describe_images", "view_image",
      "image_synthesize", "generate_image", "images_search_and_download",
      "image_query", "search_images", "image_reverse_search", "reverse_image_search",
      "remove_image_background", "enhance_image", "videos_understand", "gen_videos",
      "batch_text_to_video", "batch_image_to_video", "video_generation",
      "submit_video_generation", "query_video_generation", "audios_understand",
      "get_voice_list", "transcribe_audio", "listen_audio", "batch_text_to_audio",
      "synthesize_speech", "batch_synthesize_speech", "audio_generation",
      "batch_text_to_music", "music_generation", "matrix_web_search",
      "matrix_extract_content_from_websites", "matrix_get_asset_url",
      "matrix_get_upload_url", "matrix_upload_temp_url",
    ];
    for (const alias of required) {
      const activity = projectToolActivity({ name: alias }, `fallback-${alias}`);
      expect(activity.typeTitle.length).toBeGreaterThan(0);
      expect(activity.kind).not.toBe("tool");
    }
    for (const dynamic of ["browser_navigate", "computer_click", "mcp:other", "cron_future", "session_future", "space_future"]) {
      expect(projectToolActivity({ name: dynamic }, "fallback").kind).not.toBe("tool");
    }
    const duplicateAliases = WEBUI_TOOL_DEFINITIONS.flatMap((definition) =>
      definition.aliases.map((alias) => alias.trim().toLowerCase().replace(/[\s-]+/gu, "_")),
    );
    expect(new Set(duplicateAliases).size).toBe(duplicateAliases.length);
  });

  it("projects one tool activity with description priority, ptc title and identity", () => {
    const bash = projectToolActivity({
      tool_name: "bash",
      tool_call_id: "call-1",
      tool_call_status: 1,
      tool_call_args: JSON.stringify({ command: "ls", description: "查看文件" }),
    }, "fallback-1");
    expect(bash).toMatchObject({
      id: "call-1",
      kind: "command",
      toolName: "bash",
      title: "查看文件",
      typeTitle: "终端",
      icon: "command",
      status: "running",
    });
    expect(bash.resource).toBeUndefined();

    const noId = projectToolActivity({ name: "bash", input: { command: "ls" } }, "fallback-2");
    expect(noId.id).toBe("fallback-2");
    expect(noId.title).toBe("终端");
    expect(toolCallId({ name: "bash" })).toBeUndefined();
    expect(toolCallId({ toolCallId: " camel " })).toBe("camel");

    const ptc = projectToolActivity({
      tool_call_name: "run_code",
      tool_call_id: "run-1",
      tool_call_args: JSON.stringify({ description: "运行脚本" }),
    }, "fallback", "程序标题");
    expect(ptc.title).toBe("运行脚本");
    expect(ptc.typeTitle).toBe("运行代码");
    const ptcWithoutDescription = projectToolActivity({ tool_call_name: "run_code" }, "fallback", "程序标题");
    expect(ptcWithoutDescription.title).toBe("程序标题");
    expect(ptcWithoutDescription.typeTitle).toBe("运行代码");

    const skill = projectToolActivity({
      tool_name: "skill",
      tool_call_args: JSON.stringify({ name: "code-review", description: "审查代码" }),
    }, "fallback");
    expect(skill.title).toBe("审查代码");
    expect(skill.typeTitle).toBe("加载技能 code-review");
    expect(skill.icon).toBe("skill");
    expect(skill.kind).toBe("skill");

    const skillWithoutDescription = projectToolActivity({
      tool_name: "read_skill_file",
      tool_call_args: JSON.stringify({ skill_name: "synthetic-skill" }),
    }, "fallback");
    expect(skillWithoutDescription.title).toBe("加载技能");
    expect(skillWithoutDescription.typeTitle).toBe("加载技能 synthetic-skill");
    expect(skillWithoutDescription.resource).toEqual({
      kind: "skill", label: "synthetic-skill", name: "synthetic-skill",
    });

    const unknown = projectToolActivity({ name: "my_custom_tool", input: { description: "自定义说明" } }, "fallback");
    expect(unknown.title).toBe("自定义说明");
    expect(unknown.typeTitle).toBe("my_custom_tool");
    expect(unknown.icon).toBe("tool");
    expect(projectToolActivity({}, "fallback").typeTitle).toBe("工具");
  });

  it("extracts every resource branch from tool data and never from display or command text", () => {
    const resource = (tool: Record<string, unknown>) => projectToolActivity(tool, "fallback").resource;
    expect(resource({ tool_name: "read", tool_call_args: JSON.stringify({ path: "src/a.ts", offset: 10, limit: 5 }) })).toEqual({
      kind: "file", label: "a.ts", path: "src/a.ts", lineStart: 10, lineEnd: 14,
    });
    expect(resource({ tool_name: "ls", tool_call_args: JSON.stringify({ path: "src/components" }) })).toEqual({
      kind: "directory", label: "components", path: "src/components",
    });
    expect(resource({ tool_name: "edit", tool_call_args: JSON.stringify({ file_path: "/w/a.ts" }) })).toEqual({
      kind: "diff", label: "a.ts", path: "/w/a.ts",
    });
    expect(resource({ tool_name: "web_fetch", tool_call_args: JSON.stringify({ url: "https://example.com/a" }) })).toEqual({
      kind: "url", label: "https://example.com/a", url: "https://example.com/a",
    });
    expect(resource({ tool_name: "session_messages", tool_call_args: JSON.stringify({ session_id: "s-1" }) })).toEqual({
      kind: "session", label: "s-1", sessionId: "s-1",
    });
    expect(resource({ tool_name: "skill", tool_call_args: JSON.stringify({ name: "code-review" }) })).toEqual({
      kind: "skill", label: "code-review", name: "code-review",
    });
    expect(resource({ tool_name: "request_plugin", tool_call_args: JSON.stringify({ pluginName: "demo", displayName: "Demo" }) })).toEqual({
      kind: "plugin", label: "Demo", id: "demo",
    });
    expect(resource({ tool_name: "update_plan", tool_call_args: JSON.stringify({ planId: "plan-1", title: "计划" }) })).toEqual({
      kind: "plan", label: "计划", id: "plan-1",
    });
    expect(resource({ tool_name: "task_query", tool_call_args: JSON.stringify({ task_id: "task-1" }) })).toEqual({
      kind: "task", label: "task-1", id: "task-1",
    });
    expect(resource({ tool_name: "get_goal", tool_call_args: JSON.stringify({ goalId: "goal-1", objective: "目标" }) })).toEqual({
      kind: "goal", label: "目标", id: "goal-1",
    });
    expect(resource({ tool_name: "cron_read", tool_call_args: JSON.stringify({ cron_id: "cron-1", cron_name: "每日" }) })).toEqual({
      kind: "schedule", label: "每日", id: "cron-1",
    });
    expect(resource({ tool_name: "space_download", tool_call_args: JSON.stringify({ space_path: "/drive/a.md", local_path: "/tmp/a.md" }) })).toEqual({
      kind: "space", label: "/drive/a.md", id: "/drive/a.md",
    });
    expect(resource({ tool_name: "miniapp", tool_call_args: JSON.stringify({ appId: "app-1", name: "App" }) })).toEqual({
      kind: "miniapp", label: "App", id: "app-1",
    });
    expect(resource({ tool_name: "bash", tool_call_args: JSON.stringify({ terminal_id: "term-1", command: "cat /etc/passwd" }) })).toEqual({
      kind: "terminal", label: "term-1", id: "term-1",
    });
    expect(resource({ tool_name: "memory", tool_call_args: JSON.stringify({ target: "user", topicName: "prefs" }) })).toEqual({
      kind: "memory", label: "prefs", id: "prefs",
    });
    expect(resource({ tool_name: "browser_click", tool_call_args: JSON.stringify({ browser_id: "b-1" }) })).toEqual({
      kind: "browser", label: "b-1", id: "b-1",
    });
    expect(resource({ tool_name: "secret", tool_call_args: JSON.stringify({ authorizationId: "auth-1", name: "GitHub" }) })).toBeUndefined();
    expect(resource({ tool_name: "bash", tool_call_args: JSON.stringify({ command: "cat /etc/passwd" }) })).toBeUndefined();
    expect(resource({ tool_name: "read", tool_call_args: JSON.stringify({ path: "a.ts" }), tool_call_result_data: "b.ts" })).toMatchObject({ kind: "file", path: "a.ts" });
    expect(resource({ tool_name: "web_fetch", tool_call_args: JSON.stringify({ url: "javascript:alert(1)" }) })).toBeUndefined();
    expect(projectToolActivity({
      tool_name: "read_skill_file",
      tool_call_args: JSON.stringify({ name: "docs", path: "/skills/docs/SKILL.md" }),
    }, "fallback").resources?.map((item) => item.kind)).toEqual(["skill"]);
    expect(projectToolActivity({
      tool_name: "grep",
      tool_call_args: JSON.stringify({ pattern: "needle", path: "src" }),
      tool_call_result_data: JSON.stringify({ details: { filenames: ["src/a.ts", "src/b.ts"] } }),
    }, "fallback").resources).toEqual([
      { kind: "file", label: "a.ts", path: "src/a.ts" },
      { kind: "file", label: "b.ts", path: "src/b.ts" },
    ]);
  });

  it("marks sensitive tools in projection and keeps their resources redacted", () => {
    const secret = projectToolActivity({
      tool_name: "secret",
      tool_call_args: JSON.stringify({
        name: "GitHub",
        authorizationId: "auth-1",
        description: "token=should-not-leak",
        file_path: "/tmp/should-not-leak",
      }),
    }, "fallback");
    expect(secret.sensitive).toBe(true);
    expect(secret.title).toBe("凭据管理");
    expect(secret.resource).toBeUndefined();
    expect(secret.resources).toBeUndefined();
    const secretJson = JSON.stringify(secret);
    for (const leak of ["should-not-leak", "GitHub", "auth-1"]) {
      expect(secretJson).not.toContain(leak);
    }
    expect(projectToolActivity({
      tool_name: "credential_get",
      tool_call_args: JSON.stringify({ name: "token", file_path: "/tmp/should-not-leak" }),
    }, "fallback").sensitive).toBe(true);
    expect(projectToolActivity({
      tool_name: "mcp__vault__get_secret",
      tool_call_args: JSON.stringify({ path: "/tmp/should-not-leak" }),
    }, "fallback").sensitive).toBe(true);
    expect(projectToolActivity({ tool_name: "bash", tool_call_args: "ls" }, "fallback").sensitive).toBe(false);
    expect(projectToolActivity({ tool_name: "read", tool_call_args: "README.md" }, "fallback").sensitive).toBe(false);
  });

  it("recognises dynamic matrix media and web search capabilities", () => {
    const media = projectToolActivity({
      tool_name: "matrix_mcp",
      tool_call_args: JSON.stringify({
        tool: "matrix_generate_image",
        arguments: { prompt: "cat", output_path: "/tmp/cat.png" },
      }),
    }, "fallback");
    expect(media.icon).toBe("image");
    expect(media.typeTitle).toBe("生成图片");
    expect(media.kind).toBe("media");
    expect(media.resource).toEqual({ kind: "file", label: "cat.png", path: "/tmp/cat.png" });

    const search = projectToolActivity({
      tool_name: "matrix_mcp",
      tool_call_args: JSON.stringify({ tool: "matrix_web_search", arguments: { query: "test" } }),
      result: { details: { results: [{ title: "Example", url: "https://example.com/a" }] } },
    }, "fallback");
    expect(search.icon).toBe("web");
    expect(search.typeTitle).toBe("网页搜索");
    expect(search.kind).toBe("web");
    expect(search.resources).toEqual([{ kind: "url", label: "Example", url: "https://example.com/a" }]);

    const listTools = projectToolActivity({
      tool_name: "matrix_mcp",
      tool_call_args: JSON.stringify({ action: "list_tools" }),
    }, "fallback");
    expect(listTools.icon).toBe("search");
    expect(listTools.typeTitle).toBe("检查可用能力");
    expect(listTools.resource).toBeUndefined();
  });

  it("keeps the rendered title distinct from a single resource label", () => {
    const cases = [
      projectToolActivity({ tool_name: "skill", tool_call_args: JSON.stringify({ name: "synthetic-skill" }) }, "fallback"),
      projectToolActivity({
        tool_name: "task",
        tool_call_args: JSON.stringify({ description: "检查仓库" }),
        tool_call_result_data: JSON.stringify({ details: { task_id: "task-1" } }),
      }, "fallback"),
      projectToolActivity({ tool_name: "read", tool_call_args: JSON.stringify({ path: "README.md" }) }, "fallback"),
      projectToolActivity({ tool_name: "edit", tool_call_args: JSON.stringify({ file_path: "/w/a.ts" }) }, "fallback"),
      projectToolActivity({ tool_name: "web_fetch", tool_call_args: JSON.stringify({ url: "https://example.com/a" }) }, "fallback"),
      projectToolActivity({ tool_name: "session_create", tool_call_result_data: JSON.stringify({ details: { session_id: "s-1" } }) }, "fallback"),
    ];
    for (const activity of cases) {
      if (!activity.resource) continue;
      expect(activity.title).not.toBe(activity.resource.label);
    }
    const task = cases[1]!;
    expect(task.title).toBe("检查仓库");
    expect(task.resource).toEqual({ kind: "task", label: "task-1", id: "task-1" });
  });

  it("lists multiple search resources instead of picking the first", () => {
    const tool = {
      tool_name: "web_search",
      tool_call_id: "search-1",
      tool_call_args: JSON.stringify({ query: "example" }),
      tool_call_result_data: JSON.stringify({
        content: [{ type: "text", text: "results" }],
        details: {
          results: [
            { title: "Example A", url: "https://a.example/page" },
            { title: "Example B", url: "https://b.example/page" },
            { title: "Unsafe", url: "javascript:alert(1)" },
          ],
        },
      }),
    };
    const activity = projectToolActivity(tool, "fallback");
    expect(activity.resource).toBeUndefined();
    expect(activity.resources).toEqual([
      { kind: "url", label: "Example A", url: "https://a.example/page" },
      { kind: "url", label: "Example B", url: "https://b.example/page" },
    ]);
    expect(projectToolActivity({ ...tool }, "other").resources).toEqual(activity.resources);
  });

  it("dedupes real call ids, counts modified files and hides parent PTC rows in summaries", () => {
    expect(webuiActivitySummary([
      { tool_name: "bash", tool_call_id: "call-1", tool_call_status: 1 },
      { tool_name: "bash", tool_call_id: "call-1", tool_call_status: 2, tool_call_result_data: "ok" },
    ])).toBe("执行 1 条命令");
    expect(webuiActivitySummary([
      { tool_name: "read", tool_call_id: "r1" },
      { tool_name: "ls", tool_call_id: "r2" },
    ])).toBe("查看 2 个文件");
    expect(webuiActivitySummary([
      { tool_name: "edit", tool_call_id: "e1", tool_call_args: JSON.stringify({ file_path: "a.ts" }) },
      { tool_name: "edit_file", tool_call_id: "e2", tool_call_args: JSON.stringify({ file_path: "a.ts" }) },
      { tool_name: "write", tool_call_id: "e3", tool_call_args: JSON.stringify({ file_path: "b.ts" }) },
    ])).toBe("修改 2 个文件");
    expect(webuiActivitySummary([
      { tool_name: "run_code", tool_call_id: "outer-1", tool_call_status: 2 },
      { tool_name: "bash", tool_call_id: "child-1", parent_tool_call_id: "outer-1", tool_call_status: 2 },
    ])).toBe("执行 1 条命令");
    expect(webuiActivitySummary([
      { tool_name: "run-code", tool_call_id: "outer-2", tool_call_status: 2 },
      { tool_name: "bash", tool_call_id: "child-2", parentToolCallId: "outer-2", tool_call_status: 2 },
    ])).toBe("执行 1 条命令");
    expect(webuiActivitySummary([
      { tool_name: "run_code", tool_call_id: "outer-failed", tool_call_status: 3, error: "程序超时" },
      { tool_name: "bash", tool_call_id: "child-failed", parent_tool_call_id: "outer-failed", tool_call_status: 2 },
    ])).toBe("运行 1 个程序，执行 1 条命令");
    expect(webuiActivitySummary([
      {
        tool_name: "run_code",
        tool_call_id: "plugin-row",
        tool_call_status: 2,
        plugin_provenances: [{ pluginName: "demo" }],
      },
    ])).toBe("运行 1 个程序");
    expect(webuiActivitySummary([
      { tool_name: "bash", tool_call_id: "m1" },
      { tool_name: "read", tool_call_id: "m2" },
    ])).toBe("执行 1 条命令，查看 1 个文件");
    expect(webuiActivitySummary([
      { tool_name: "glob", tool_call_id: "f1", tool_call_args: JSON.stringify({ pattern: "*.ts" }) },
      { tool_name: "find", tool_call_id: "f2" },
      { tool_name: "delete_file", tool_call_id: "d1", tool_call_args: JSON.stringify({ path: "a.ts" }) },
      { tool_name: "delete_file", tool_call_id: "d2", tool_call_args: JSON.stringify({ path: "a.ts" }) },
      { tool_name: "edit", tool_call_id: "e1", tool_call_args: JSON.stringify({ file_path: "b.ts" }) },
      { tool_name: "generate_image", tool_call_id: "i1", tool_call_args: JSON.stringify({ prompt: "cat" }) },
    ])).toBe("查找 2 次，删除 1 个文件，修改 1 个文件，处理 1 个媒体");
    expect(webuiActivitySummary([
      { tool_name: "spawn_agent", tool_call_id: "a1", tool_call_args: JSON.stringify({ description: "run" }) },
      { tool_name: "skill", tool_call_id: "s1", tool_call_args: JSON.stringify({ name: "review" }) },
      { tool_name: "bash", tool_call_id: "c1" },
      { tool_name: "read", tool_call_id: "r1", tool_call_args: JSON.stringify({ path: "a.ts" }) },
      { tool_name: "web_fetch", tool_call_id: "w1", tool_call_args: JSON.stringify({ url: "https://example.com" }) },
    ])).toBe("调用 Agent 1 次，加载 1 个技能，执行 1 条命令等 5 类操作");
    expect(webuiActivitySummary([
      { tool_name: "bash", tool_call_id: "x1" },
      { tool_name: "bash", tool_call_id: "x1" },
      { tool_name: "read", tool_call_id: "x2", tool_call_args: JSON.stringify({ path: "a.ts" }) },
      { tool_name: "read", tool_call_id: "x3", tool_call_args: JSON.stringify({ path: "a.ts" }) },
      { tool_name: "skill", tool_call_id: "x4", tool_call_args: JSON.stringify({ name: "review" }) },
      { tool_name: "web_search", tool_call_id: "x5" },
    ])).toBe("执行 1 条命令，查看 1 个文件，加载 1 个技能，查看 1 个网页");
    expect(webuiActivitySummary([])).toBe("执行 0 个操作");
  });
});

/**
 * `normalizeWebuiClientMessage` is the one client-owned seam that sees raw wire
 * history, and its whole job is to rebuild a message the projection can trust.
 * `projectReplyMessageParts` then reads `message.msgContent?.trimStart()` on the
 * strength of that, and calls `.replace` on the same value further down, so a
 * non-string that survives normalization raises a `TypeError` from inside the
 * transcript render.
 *
 * The trap this pins: a conditional spread can only *add* a normalized value,
 * so rebuilding from `...message` lets a malformed input field pass straight
 * through unless it is stripped first. The number/object/array cases below all
 * arrive on the top-level camelCase field, which is where the guard has to hold.
 */
describe("wire message normalization drops a non-string content field", () => {
  const malformed = [
    ["number", 42],
    ["object", { eventType: "todo_updated", todos: [{ content: "x", status: "pending" }] }],
    ["array", [{ eventType: "todo_updated" }]],
  ] as const;

  for (const [label, msgContent] of malformed) {
    it(`drops a top-level ${label} msgContent instead of throwing`, () => {
      const message = { msgId: `hostile-${label}`, role: "assistant", msgContent, timestamp: 1 };
      expect(() => projectReplyMessage(message as never)).not.toThrow();
      // Dropped, not coerced: a number is not a message body, and rendering
      // "42" as a transcript row would be worse than rendering nothing.
      expect(projectReplyMessage(message as never)).toEqual([]);
    });

    it(`drops a top-level ${label} thinkingContent instead of throwing`, () => {
      // The same defect on the sibling field, which `projectReplyMessageParts`
      // reaches through `message.thinkingContent?.trim()`. Fixed together
      // because they are the same conditional-spread bug in the same function.
      const message = { msgId: `hostile-think-${label}`, role: "assistant", msgContent: "ok", thinkingContent: msgContent, timestamp: 1 };
      expect(() => projectReplyMessage(message as never)).not.toThrow();
    });
  }

  const malformedCollections = [
    ["number", 42],
    ["string", "not-a-list"],
    ["object", { a: 1 }],
  ] as const;

  for (const [label, toolCalls] of malformedCollections) {
    it(`drops a non-array ${label} toolCalls instead of throwing`, () => {
      // The same conditional-spread defect on the collection fields:
      // `projectReplyMessageParts` reached `(message.toolCalls ?? []).entries`.
      const message = { msgId: `hostile-tools-${label}`, role: "assistant", msgContent: "ok", toolCalls, timestamp: 1 };
      expect(() => projectReplyMessage(message as never)).not.toThrow();
    });
  }

  it("drops a non-array parts field instead of throwing", () => {
    const message = { msgId: "hostile-parts", role: "assistant", msgContent: "ok", parts: "not-a-list", timestamp: 1 };
    expect(() => projectReplyMessage(message as never)).not.toThrow();
  });

  it("still keeps a well-formed string content field", () => {
    // The control that stops the drop above from passing by discarding every
    // message: normalization has to keep the content it is asked to keep.
    const items = projectReplyMessage({ msgId: "ok-1", role: "assistant", msgContent: "Plain answer", timestamp: 1 } as never);
    expect(items).toHaveLength(1);
    expect(JSON.stringify(items)).toContain("Plain answer");
  });

  it("still promotes a string content field out of rawJson", () => {
    // The path the seam exists for: a persisted snake_case body has to survive
    // the rebuild as a camelCase `msgContent`.
    const items = projectReplyMessage({
      msgId: "ok-raw",
      role: "assistant",
      rawJson: JSON.stringify({ msg_content: "Persisted answer" }),
    } as never);
    expect(JSON.stringify(items)).toContain("Persisted answer");
  });

  it("still omits a serialized todo_updated event from the transcript", () => {
    expect(projectReplyMessageParts({
      msgId: "todo-event",
      role: "assistant",
      msgContent: JSON.stringify({ eventType: "todo_updated", todos: [] }),
    })).toEqual([]);
  });

  it("does not throw when `attachments` is not an array on the wire", () => {
    // `attachments` was the one field the normalizer guarded everywhere
    // EXCEPT: it was not in the strip list and not in the conditional
    // spreads, so it rode through `...remainder` and
    // `projectMessageAttachments` ran a bare `for...of` over it. Measured on
    // the base this port was written against:
    //   attachments={"a":1}  -> TypeError: attachments is not iterable
    for (const attachments of [{ a: 1 }, 42, true, "str"] as unknown[]) {
      expect(() =>
        projectReplyMessage({ msgId: "bad-attachments", role: "assistant", msgContent: "ok", attachments } as never),
      ).not.toThrow();
    }
  });

  it("renders one PTC media attachment in history and live parts, without a second row for the note", () => {
    const mediaTag = '<media src="https://example.invalid/a.png" name="a.png" />';
    const note = "[Image: original 100x100, displayed at 50x50. The model should see the sizes.]";
    const history = projectReplyMessageParts({
      msgId: "ptc-media-history",
      role: "assistant",
      msgContent: `看这张图\n${mediaTag}\n${note}`,
    });
    const historyAssets = history.filter(
      (part): part is Extract<(typeof history)[number], { type: "asset_list" }> => part.type === "asset_list",
    );
    expect(historyAssets).toHaveLength(1);
    expect(historyAssets[0]?.assets).toHaveLength(1);
    // The note is text, not a second attachment and not a second asset row.
    expect(history.filter((part) => part.type === "asset_list")).toHaveLength(1);

    const live = projectReplyMessageParts({
      msgId: "ptc-media-live",
      role: "assistant",
      parts: [
        { id: "p-text", type: "text", content: mediaTag },
        { id: "p-note", type: "text", content: note },
      ],
    });
    expect(live.filter((part) => part.type === "asset_list")).toHaveLength(1);
    const liveAssets = live.find((part) => part.type === "asset_list");
    expect(liveAssets && liveAssets.type === "asset_list" ? liveAssets.assets : []).toHaveLength(1);
  });

  it("does not render the PTC compaction reminder as a transcript row", () => {
    // The target runtime persists PTC's reminder as a hidden custom part
    // (`customType: "ptc_compaction_reminder"`) in canonical history, never as a
    // display message. This fixture pins the projection side of that contract:
    // if the marker ever reaches the message parts, it still produces no row.
    const items = projectReplyMessage({
      msgId: "ptc-compaction-marker",
      role: "assistant",
      msgContent: "",
      parts: [
        { id: "reminder-1", type: "custom", customType: "ptc_compaction_reminder", content: "PTC rules" },
      ],
    } as never);
    expect(items).toEqual([]);
  });

  it("keeps a real attachments array working", () => {
    const items = projectReplyMessage({
      msgId: "ok-attachments",
      role: "user",
      msgContent: "see this",
      attachments: [{ id: "a1", type: "image", file_name: "shot.png" }],
    } as never);
    expect(JSON.stringify(items)).toContain("shot.png");
  });
});
