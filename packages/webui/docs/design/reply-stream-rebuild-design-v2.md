> 验收依据：本文件是 WebUI 回复流重建的验收口径正本，后续实施与验收以本文条款为准；正文是撰写当时状态的自述（如“未提交、在 main”等），入库后正文未改动。

# WebUI 回复流渲染从零重建设计（修订版 v2，待复审）

**结论：已按 5 条阻塞项、2 条重要项和门禁补漏逐条修订；修订版可以据此评审是否开工，但仍不宣称性能、行数和视觉实测已通过——这些按设计保留为实施阶段验收。** 全稿只读写成：未修改产品代码、未提交、未建分支或 worktree、未重建 `dist-webui`、未重启服务；`git status --porcelain` 为空，当前分支 `main`，HEAD `a7b657b61`。产物即本回复中的设计全文，未写入仓库。

本轮回代码复核后对用户证据的补充/校正：

| 项 | 复核结论 |
|---|---|
| 21 个删除文件 | 全部存在，`wc -l` 合计 **7,185** 行，与用户核实一致 |
| `webui-mermaid.tsx` | 实测 **355** 行（用户提到 356；当前 `wc -l` 为 355，以 355 为准），唯一产品消费方是 `markdown.public.tsx:3` |
| `message-file-reference.ts` | 36 行，被旧 markdown 与 3 个旧 transcript 组件引用；`diff-workspace-boundary.ts:14` 只有注释提及，无代码导入 |
| `stream-state.public.ts` | 28 行，只依赖 `contracts/value-readers`，**不依赖 21 个文件**；仅被 `webui-stream.test.ts`、`webui-ownership-acceptance.test.ts:63`、`path-metadata-f00.json:4025` 引用 |
| 依赖基线 | `webui-dependency-baseline.json` 的 `entries`、`cycles` 均为空，删除 21 文件不会触发 stale-baseline；但新增模块若有未解析导入会失败 |
| `path-metadata-f00.json` | 21 条路径都在（3431–4034 行）；该夹具只断言「当前源路径必须已登记 + 每条登记分类一致」，**删除旧文件本身不失败，新增源路径未登记才失败**（`webui-dependency-check.test.ts:82-90`）。仍列入需同步清单：新路径必须按 README 规则补 case |
| 部分门禁测试 | 真正读源文件会 ENOENT 的：`turn-boundary-prohibitions`、`event-kinds`、`transcript-file-anchor-anchors`、`webui-ownership-acceptance`、38 个单测文件等；`webui-dependency-check.test.ts:234,247,254,335,462`、`webui-role-check.test.ts:197,306,308` 是纯路径/合成 fixture 断言，当前不会 ENOENT，但对象已删除，必须一并改写，避免留下指向不存在路径的空合同 |

---

## 1. 架构方向

### 1.1 分层与依赖方向

保留已认可的分层方向：**transport → bindings → application → projection → contracts，ui 在最上**。传输层原样保留。业务按职责拆成两个新业务，turn 业务保留控制面并发布新契约：

```mermaid
flowchart TB
  T["transport: platform/wire.ts, transport.ts, conversation/stream-loop.ts"] --> B["bindings: 事件接入、rAF 调度注入、hooks"]
  B --> TA["turn/application: 新 sink + 控制面命令"]
  B --> RA["reply-stream/application: ReplyStreamOwner + 结算调度"]
  TA --> TP["turn/projection: TurnStreamState 纯 reducer"]
  TA -->|"仅通过 reply-stream/contracts 的端口"| RP["reply-stream/projection: 纯块构建/增量折叠"]
  RA --> RP
  RP --> RC["reply-stream/contracts"]
  TP --> TC["turn/contracts/turn-stream.ts"]
  RA --> MC["markdown/contracts + markdown/projection（解析）"]
  RU["reply-stream/ui: ReplyTranscript / 过程块"] --> RP
  RU --> MU["markdown/ui: 唯一的 MarkdownDocument 块渲染器"]
  EU["外部业务：interactions / plugins / workspace"] --> MU
  MU --> MC
```

依赖硬约束：

- `features/reply-stream/projection/*` 与 `features/markdown/projection/*` 的文件基名不在 `PROJECTION_DOMAIN`（`scripts/lib/webui-dependency-rules.mjs:349-361`），因此按规则判为 **view**；view 只允许依赖 `domain / contracts / shared`。设计明确规定：**projection 保持纯粹，不导入 application、mechanisms 或 React**；带状态、带调度的逻辑一律放 `application` 或 `bindings`。`PROJECTION_DOMAIN` 不新增条目。
- `application` 不碰 DOM：rAF、`performance.now`、`setTimeout` 都以函数参数注入（沿用 `transcript-settlement.ts:28-34` 的 `setTimer` 注入方式），默认实现放在 `bindings`。
- 跨业务只能经 `contracts` 或 `*.public.ts(x)`。

### 1.2 业务归属与谁发布

| 业务 | 拥有什么 | 发布面 | 备注 |
|---|---|---|---|
| `features/turn` | turn 生命周期、lease/generation、cursor、phase、refusal、runtimeEvents、actionDeltas、workspace 进度协调、流式接入 sink | **新契约 `features/turn/contracts/turn-stream.ts`**：`TurnStreamState`、`TurnStreamPhase`、`isTurnStreamLive`、`matchesTurnStreamIdentity`、`initialTurnStreamState`、`TurnStreamSubscription`、`TurnStreamPayloadKind`、`TurnStreamPayloadRecognised`；以及新 `projection/turn-stream.ts`、`projection/turn-recovery.ts`、`application/turn-stream-sink.ts`、`application/turn-stream-bundle.ts` | 回答用户要求：**保留替代契约，属 turn 业务，由 turn 发布**。旧的 `WebuiStreamState`、`WebuiStreamMessage`、`isTurnLive`、`matchesWebuiTurnIdentity` 不沿用；`same purpose, new names`，使旧符号零命中成为可能 |
| `features/reply-stream` | 回复内容状态与生命周期：正在输出的 turn、块模型、增量更新、结算为持久记录、历史页面合并、过程/回答编排、块级订阅 | `contracts/reply-model.ts`（`ReplyTurn`、`ReplyBlock`、`ReplyProcessPart`、`ReplyAnswerBlock`）、`contracts/reply-state.ts`（`ReplyStreamState`、`ReplyObservedRecord`）、`contracts/reply-events.ts`（`ReplyIngressEvent`、`ReplyFramePort`）、`contracts/reply-view.ts`（`ReplyMessageActionCapabilities`、`ReplyQuestionnaireResponseSummary`、`ReplyRuntimeWarningView`）；`application/reply-stream-owner.ts`、`application/reply-settlement.ts` + `reply-settlement.public.ts`；`projection/reply-blocks.ts` 等；`ui/ReplyTranscript.public.tsx` 等 | 回答只在 `ReplyTurnRow` 的 answer 区挂载一次；过程摘要在上，回答在下，不复制到第二处 |
| `features/markdown` | markdown 解析、有界增量窗口、全部静态产品规则、单一块→DOM 渲染器、mermaid 与文件引用 | `contracts/markdown.ts`、`contracts/file-reference.ts`；`projection/*`（parser、incremental-window、inline-rules、code-fence、math、media）；`ui/MarkdownDocument.public.tsx`（静态与活流共用的唯一 markdown 渲染器）、`ui/MarkdownBlockView.tsx`、`ui/MarkdownInlineView.tsx`、`ui/MarkdownCodeBlock.tsx`、`ui/MarkdownTable.tsx`、`ui/MarkdownMedia.tsx`、`ui/MermaidDiagram.public.tsx` | 旧的 3 个外部消费方改从这里导入 `MarkdownDocument` |

### 1.3 相对旧链路解决/放弃什么

- 解决：旧 `WebuiStreamState` 同时装控制面和回复内容、每帧整条 transcript 重投影、字符串拼接与整块重渲染、块缓存、rAF 等一帧再提交、组件内 4 个 context 与 setTimeout 清理、同一内容两个渲染入口等。
- 放弃：旧 `upsertMessage`/`blockSignature` 缓存、`WEBUI_STREAM_REVEAL_WINDOW_MS` 清理定时器、`.message-animate-in`/`.webui-markdown-stream-new` 样式与旧测试契约、`WebuiStream*Context` 流式上下文机制；不保留切回旧实现的特性开关。
- 复用但**不属于旧回复流实现**的设施：`platform/wire.ts`、`platform/transport.ts`、`conversation/stream-loop.ts` 传输与循环机制；`marked`、`katex`、`highlight.js`、`mermaid` 第三方库；session store 读写骨架；现有叶子组件 `MessageActions.tsx`、`QuestionnaireResponse.tsx`、`DiffCard`、`MessageAttachments`、`MiniAppSuggestionCard`、`PlanDelivery`、`TurnNavigator`、`OutputError.public.tsx` 等（仅类型/入口对接改写）。

---

## 2. 范围枚举与删除/不动边界

### 2.1 整条链路范围（file:line 证据）

| 链路环节 | 现状证据 | 处理 |
|---|---|---|
| 传输接入 | `client/platform/wire.ts:520-574`（554 同步 onFrame，555-559 `[DONE]`）；`platform/transport.ts:516-520`；`conversation/stream-loop.ts:3-32,209-471,289-298,407-421`；`platform/event-channel.ts:1-31` | **不动**（保留） |
| 流接入 sink 与 bundle | `features/turn/application/stream-loop-sink.ts:81-243`（accept 143-146）；`stream-state-bundle.ts:5-23` | 删除并按新契约改写为 `turn-stream-sink.ts` / `turn-stream-bundle.ts` |
| 旧流状态机 | `features/turn/contracts/stream-state.ts:1-209`（phase 131-138、`isTurnLive` 81-83）；`turn/projection/stream-state.ts:214-319`（`upsertMessage` 245-319、字符串拼接 300-305）、`356-483`（`applyFrameData`，chunk 445-455）、`493-542`（`reduceWebuiStreamFrame`）；`stream-recovery.ts:15-19` | 删除；控制面迁入新 `turn-stream.ts`，内容累加迁入 reply-stream |
| 已发布读面 | `features/turn/projection/stream-state.public.ts:1-28` | **不动**（不依赖删除文件） |
| 应用状态与绑定 | `application/session-store.ts:324-334,377-418`；`application/state.ts:24-40,48-65`；`application/selectors.ts:50-59`；`bindings/use-session-state.ts:59-82`；`application/create-application.ts:71-73,147,162-167,799` | 改写为 `TurnStreamState` + 新 `reply` 切片与选择器/hook |
| 旧投影/模型 | `features/transcript/projection/message-parts.ts:404-512`；`message-projection.ts:232-329`；`transcript-projection.ts:10-13,43-145,193-249,262-375`；`transcript-view-model.ts:37-69,93-141,143-196,226-294,319-361`；`ptc-parts.ts`；`tool-projection.ts`；`settled-turn.ts:112-137`；`transcript-shape.ts`；`contracts/transcript-view.ts:1-130`；`application/transcript-settlement.ts:1-166` | 全部删除，职责改写进 reply-stream |
| markdown 渲染 | `features/transcript/ui/markdown.public.tsx:1-20,40-179,180-288,290-391,393-508,510-740,742-890`；`webui-mermaid.tsx:1-355`；`projection/message-file-reference.ts:1-36`；`client/styles/markdown.css:318-331` | 删除旧文件；静态产品规则重写进 `features/markdown`；mermaid 与文件引用迁出（见 8.5） |
| 组件树 | `SessionTranscript.tsx:1-486`（contexts 356-357、groups 391-437、resume/finish 402-415、占位 439-444）；`MessageItem.tsx:1-359`（入场上类 257、314）；`AssistantBody.tsx:1-394`；`TranscriptPrimitives.tsx:1-731`；`ActivityIndicator.tsx:1-290` | 全部删除并重建 |
| 样式/动效 | `transcript.css:106-116`（`.message-animate-in`/`message-appear`）；`transcript.css:118-135`（`webui-turn-jump-flash`，**保留**）；`client/styles/markdown.css:318-331`；`docs/design/motion-inventory.json:18,36-45,67-71` | 删除旧动画段；保留跳转高亮；新动画登记清单 |
| 测试与门禁 | 见第 11 节 | 重写/同步 |

### 2.2 21 个文件逐项处置（文件级全部删除，功能级区分改写/迁出/真删除）

| # | 文件 | 行数 | 处置 | 新归属 |
|---|---|---:|---|---|
| 1 | `features/transcript/ui/markdown.public.tsx` | 890 | 删除；约 500–540 行静态产品规则重写，约 310–350 行揭示/缓存/上下文机制**真删除** | `features/markdown/*` |
| 2 | `features/transcript/ui/SessionTranscript.tsx` | 486 | 删除，改写 | `features/reply-stream/ui/ReplyTranscript.public.tsx` 等 |
| 3 | `features/transcript/ui/MessageItem.tsx` | 359 | 删除，改写 | `ReplyTurnRow.tsx` + 用户/助手行 |
| 4 | `features/transcript/ui/AssistantBody.tsx` | 394 | 删除，改写 | `ReplyTurnRow` / 回答块编排（回答唯一挂载） |
| 5 | `features/transcript/ui/TranscriptPrimitives.tsx` | 731 | 删除，改写 | `ReplyProcessSummary.tsx` / Thinking / Tool / PTC 块 |
| 6 | `features/transcript/ui/ActivityIndicator.tsx` | 290 | 删除，改写 | `ReplyActivityIndicator.tsx`（lottie 归属同步） |
| 7 | `projection/transcript-view-model.ts` | 384 | 删除，改写 | `reply-stream/projection/reply-layout.ts` |
| 8 | `projection/transcript-projection.ts` | 375 | 删除，改写 | `reply-layout.ts` / 分组与导航投影 |
| 9 | `projection/message-projection.ts` | 360 | 删除，改写 | `reply-blocks.ts` / `message-blocks.ts` |
| 10 | `projection/message-parts.ts` | 789 | 删除，改写 | `message-blocks.ts` / `tool-blocks.ts` |
| 11 | `projection/ptc-parts.ts` | 277 | 删除，改写 | `ptc-blocks.ts` |
| 12 | `projection/tool-projection.ts` | 298 | 删除，改写 | `tool-blocks.ts` |
| 13 | `projection/settled-turn.ts` | 137 | 删除，改写 | `reply-stream/projection/settled-reply.ts` |
| 14 | `projection/transcript-shape.ts` | 62 | 删除，改写 | `reply-stream/contracts/reply-model.ts` |
| 15 | `contracts/transcript-view.ts` | 130 | 删除，改写 | `reply-view.ts` / `reply-model.ts` |
| 16 | `application/transcript-settlement.ts` | 166 | 删除，改写 | `reply-stream/application/reply-settlement.ts` + `.public.ts` |
| 17 | `turn/projection/stream-state.ts` | 542 | 删除；控制面改写、内容累加改写；`upsertMessage` 字符串拼接与旧缓存逻辑真删除 | `turn/projection/turn-stream.ts` + `reply-stream/projection/streaming-reply.ts` |
| 18 | `turn/projection/stream-recovery.ts` | 19 | 删除，改写 | `turn/projection/turn-recovery.ts` |
| 19 | `turn/contracts/stream-state.ts` | 209 | 删除；workspace 进度类型**迁出**到 workspace 业务，其余拆分改写 | `turn/contracts/turn-stream.ts`、`reply-stream/contracts/*`、`workspace/contracts/progress.ts` |
| 20 | `turn/application/stream-loop-sink.ts` | 264 | 删除，改写 | `turn/application/turn-stream-sink.ts` |
| 21 | `turn/application/stream-state-bundle.ts` | 23 | 删除，改写 | `turn/application/turn-stream-bundle.ts` |
|  | **合计** | **7,185** | **21/21 文件级删除** |  |

清单外但随旧实现迁移/保留的关联文件：

| 文件 | 行数 | 处置 |
|---|---:|---|
| `features/transcript/ui/webui-mermaid.tsx` | 355 | **迁出/改写**：删除旧路径，改写为 `features/markdown/ui/MermaidDiagram.public.tsx`；旧 `markdown.public` 在 S1 同步改引，避免双份实现 |
| `features/transcript/projection/message-file-reference.ts` | 36 | **迁出**：删除旧路径，逻辑进入 `features/markdown/contracts/file-reference.ts`（纯函数，无导入）；旧 UI 在 S1 同步改引 |
| `features/turn/projection/stream-state.public.ts` | 28 | **保留不动** |
| `features/transcript/ui/MessageActions.tsx`、`QuestionnaireResponse.tsx` | 不删 | **保留**，只改写类型导入（见第 4 节） |
| `client/styles/markdown.css` 其余样式、`transcript.css` 其余布局、跳转高亮 | 保留 | 不动视觉基线；只删两段旧动画 |

**口径修正**：对外说「删除 21 个文件、7,185 行」时，必须同时说明：这 7,185 行是**文件级删除行数**；不是 7,185 行功能全部消失。功能上分为：真删除（旧揭示/缓存/上下文/旧流式状态机制）、改写（绝大多数 UI/投影/结算/流控制职责）、迁出（mermaid 355 行、文件引用 36 行、workspace 进度类型）。旧回复流相关源码总规模为 **21 文件 7,185 + 迁出 391 = 7,576 行**（另保留 `stream-state.public.ts` 28 行不计入删除）。

**不动边界（明确不删/不改语义）**：传输与事件循环四文件；turn 控制面只有导入和类型改写、生命周期语义保留；`stream-state.public.ts`；`MessageActions.tsx`、`QuestionnaireResponse.tsx`；`DiffCard`、附件、MiniApp 建议卡、PlanDelivery、TurnNavigator、TranscriptSkeletons、`OutputError.public.tsx`；`transcript-scroll.ts`、`use-transcript-scroll.ts`（适配新行选择器）；`transcript.css:118-135` 跳转高亮；共享 `ui/` 组件与 motion foundations。

---

## 3. 调用方迁移矩阵（阻塞 1）

### 3.1 24 条边：turn 控制面与 4 个清单外引用方

| 引用方:行 | 旧导入 | 删除后改用 |
|---|---|---|
| `features/turn/application/composer-submission.ts:34` | `ownsWebuiStreamGeneration` | `turn/projection/turn-stream.ts` 的 `ownsTurnStreamGeneration` |
| `composer-submission.ts:37` | `streamRecoveryProjection` | `turn/projection/turn-recovery.ts`（恢复锚点的控制面事实）+ reply port 的 `replaceFromHistory` |
| `composer-submission.ts:38` | `streamStateBundle` | `turn/application/turn-stream-bundle.ts` |
| `effect-reducer.ts:64` | `WebuiWorkspaceProgressState` | `features/workspace/contracts/progress.ts`（类型迁回 workspace） |
| `effect-reducer.ts:65` | `claimWebuiSubscriptionTurn`、`decideWebuiSessionStart`、`matchesWebuiTerminalTurn`、`WebuiStreamState` | `turn-stream.ts` 对应新函数 + `TurnStreamState` |
| `event-coordinator.ts:36` | `WebuiStreamState` | `TurnStreamState` |
| `stream-frame-classify.ts:14` | `streamStateBundle` | `turn-stream-bundle` |
| `stream-lease-controller.ts:8` | `WebuiStreamState` | `TurnStreamState` |
| `stream-lease.ts:22` | `WebuiStreamState`、`WebuiStreamSubscription`、`WebuiSubscriptionReleaseScope` | `TurnStreamState` 等新契约同名概念 |
| `stream-phase-commands.ts:14,15` | `settleAbortedStream`、`WebuiStreamState` | `settleAbortedTurnStream`、`TurnStreamState` |
| `turn-command-writer.ts:8,10` | `buildWebuiStreamLoopSink`、`WebuiStreamState` | `buildTurnStreamSink`、`TurnStreamState` |
| `turn-commands.ts:45` | `isWebuiSubscriptionProbeCurrent`、`ownsWebuiStreamGeneration`、`resolveWebuiSubscriptionRecheck`、`settleStaleWebuiSubscription`、`WebuiStreamState` | `turn-stream.ts` 新命名函数 + `TurnStreamState` |
| `turn-commands.ts:46` | `streamRecoveryProjection` | `turn-recovery.ts` |
| `turn-commands.ts:57` | `streamStateBundle` | `turn-stream-bundle` |
| `turn-coordinator.ts:28,30,33` | `WebuiStreamState`、`buildWebuiStreamLoopSink`、`streamStateBundle` | `TurnStreamState`、`buildTurnStreamSink`、`turn-stream-bundle`；构造时注入 reply 帧端口 |
| `turn-lifecycle-commands.ts:13` | `initialWebuiStreamState` | `initialTurnStreamState` |
| `turn/contracts/interaction-phase-intents.ts:14` | `WebuiStreamState` | `TurnStreamState`（`WebuiStreamPhase` → `TurnStreamPhase`） |
| `transcript/contracts/message-stream.ts:24` | `WebuiStreamMessage` | `ReplyObservedRecord`（reply-stream contracts）；160-209 行 `projectWebuiMessageToStreamMessage` 改写为 `projectWebuiMessageToObservedReply` |
| `transcript/ui/MessageActions.tsx:34` | `WebuiMessageActionCapabilities` | `ReplyMessageActionCapabilities`（`reply-view.ts`），组件保留 |
| `transcript/ui/QuestionnaireResponse.tsx:10` | `WebuiQuestionnaireResponseSummary` | `ReplyQuestionnaireResponseSummary`，组件保留 |

### 3.2 18 个清单外文件（25 条边）

| 引用方:行 | 旧导入 | 删除后改用 / 动作 |
|---|---|---|
| `interactions/ui/PlanModeCards.public.tsx:24` | `WebuiMarkdown` | `MarkdownDocument`（`features/markdown/ui/MarkdownDocument.public.tsx`）静态模式，其余不动 |
| `plugins/ui/SkillDetailDialog.tsx:23` | `WebuiMarkdown` | 同上 |
| `workspace/ui/WorkspaceFilePreview.tsx:13` | `WebuiMarkdown` | 同上 |
| `client/main.tsx:7` | 再导出 `WebuiSessionTranscript` | 改为再导出 `WebuiReplyTranscript`（`features/reply-stream/ui/ReplyTranscript.public.tsx`） |
| `shell/WebuiClientFoundationApp.tsx:73,138` | `WebuiSessionTranscript`、`deriveConversationUsageNotice` | 用 `WebuiReplyTranscript`；usage 推导改从 `features/reply-stream/projection/reply-usage.public.ts` |
| `application/create-application.ts:71,73,147` | `createWebuiTranscriptSettlementOwner`、`isTurnLive`、`WebuiStreamState` | `createWebuiReplySettlementOwner`、`isTurnStreamLive`、`TurnStreamState`；并为 session 装配 `reply` 切片与 reader |
| `application/session-store.ts:30` | `WebuiStreamState` | `TurnStreamState`；session 记录新增 `reply: ReplyStreamState` 写入通道 |
| `application/state.ts:24,25,26` | `initialWebuiStreamState`、`WebuiStreamState`、`WebuiStreamMessage` | `initialTurnStreamState`、`TurnStreamState`；`retainedMessages` 类型改 `ReplyObservedRecord` 并归 `reply` 切片 |
| `application/selectors.ts:16` | `WebuiStreamState` | `TurnStreamState`；新增 `selectWebuiSessionReply` |
| `bindings/use-session-state.ts:30` | `WebuiStreamState` | `TurnStreamState`；新增 `useWebuiSessionReply` / 块订阅 hooks |
| `projection/common/goal-message.ts:18` | `WebuiStreamMessage` | `ReplyObservedRecord` |
| `extension/application/composer-port.ts:2,3` | `isTurnLive`、`WebuiStreamState` | `isTurnStreamLive`、`TurnStreamState` |
| `workspace/projection/workspace-progress.ts:21,28` | 从 turn 契约引 workspace 进度类型 | 改从 `features/workspace/contracts/progress.ts` 导入/再导出 |
| `workspace/contracts/progress.ts:27` | 从 turn 契约引类型 | 在自己的契约文件声明 `WebuiWorkspaceTodo` / `Subagent` / `ProgressState` 等，解除对 turn 的反向依赖 |
| `composer/contracts/composer-turn.ts:5` | `WebuiStreamState` | `TurnStreamState` |
| `composer/ui/WebuiComposer.tsx:138` | `isTurnLive` | `isTurnStreamLive` |
| `sessions/projection/session-activity.ts:35` | `matchesWebuiTurnIdentity` | `matchesTurnStreamIdentity` |
| `shell/ConnectionStatus.tsx:3` | `WebuiStreamState` | `TurnStreamState`（只取 `["phase"]`） |

`stream-state.public.ts`：不删不改；`webui-ownership-acceptance.test.ts:63` 保留该条已发布路径。

---

## 4. 内容块渲染唯一化与已结算轮交接（阻塞 2）

**硬规则：内容块 → DOM 只有一套渲染组件，历史与活流共用。** 旧稿中的 `ReplyTextBlock / ReplyCodeBlock / ReplyTableBlock / ReplyMediaBlock` 全部取消（约 340 行重复职责删除），由 `features/markdown/ui` 的 `MarkdownDocument` 唯一负责 markdown 内容块的 DOM；`features/reply-stream/ui` 不再出现任何 code/table/media/text 的 DOM 渲染器。

| 内容类型 | 唯一渲染器 | 历史静态 | 活流增量 |
|---|---|---|---|
| 段落、标题、列表、引用、表格、数学、代码块、内联代码/文件链接/媒体、mermaid | `MarkdownDocument`（内部 `MarkdownBlockView` / `MarkdownInlineView` / `MarkdownCodeBlock` / `MarkdownTable` / `MarkdownMedia` / `MermaidDiagram`） | `source` 一次性解析为 `MarkdownDocumentModel`，无动画 | 同一组件，接收活流块模型与揭示 run 列表；只更新正在输出的块模型 |
| thinking、tool、PTC、diff、附件、widget、questionnaire、warning/error | `features/reply-stream/ui/ReplyProcessSummary` 等过程组件 + 保留的叶子组件 | 同一组件 | 同一组件；过程块与回答块分区域，回答只在 answer 区挂载一次 |

`MarkdownDocument.public.tsx` 公开 props 兼容三个外部业务：`source`（静态）或 `blocks`（活流）、`onOpenFile`、`workspaceDir`、`workspaceFileUrlProvider`；解析器在组件外（或静态模式下由组件内一次解析）。

**已结算轮不做交接替换**：

- 取消 Q5-A 的“live owner 持有已结算轮，下一轮/离开会话才交回历史静态渲染”。
- 唯一数据模型 `ReplyTurn` 由纯函数 `buildReplyTurn(records)` 生成；live owner 的增量结果在 `done` 时经同一 builder 归一为同一个 `ReplyTurn` 并写入 reply 切片的同一 `turnId` 记录。列表只按 `turnId`（或持久化后的 messageId 映射）维护一条记录。
- 历史分页只补齐 store 中不存在或更早的轮次；已结算轮**不在渲染时被历史投影替换**。只有显式替换事件（retry/edit/rewind/overflow）才更新该 turn 的模型，且仍走同一组件树。
- React key：`turnId` 稳定；块 key 用 `${turnId}:${kind}:${ordinal}`；不切换组件类型、不改变根元素。测试断言：`done` 之后 answer 区根 DOM 节点 identity 不变（MutationObserver 无 removedNodes 重建）、无重放动画。
- 唯一渲染器同时服务历史与活流，交接瞬间只有“数据模型归一”，没有第二套 renderer、没有 DOM 重建或闪动。

---

## 5. Continuous reveal with a blue-violet glow

The reply store commits every character immediately. Animation is a presentation of that commit and does not control turn completion or history synchronization.

- `useReplyReveal` compares a surface with its last committed text. Each new grapheme receives an absolute start time. At most 256 graphemes remain active per surface. Earlier overflow settles immediately. Replacement, truncation, a burst of 50 frames, reduced motion and termination settle immediately.
- `webui-markdown-reveal-glow` starts successive glyphs up to 22 ms apart. Bursts shorten the spacing of pending glyphs to keep the lead within 420 ms. Visible glyphs keep their start times. Opacity rises from zero to full in 144 ms. A stationary blue-violet shadow and tint fade to the inherited text style over 480 ms. The animation runs once and keeps the glyph geometry fixed.
- Markdown offsets are absolute throughout the incremental window. A block containing an active range stays in the tail. A surviving span keeps its key, and a replacement span resumes at the elapsed time of the original append. Tool text uses the same span renderer. A code fence restores highlighting after the live runs finish.
- Reasoning uses the same icon, label and row spacing as terminal and file activities. Its indented text reserves the smaller of 220 px and 32% of the viewport height for its scrollable text. The heading stays fixed. The reasoning region and transcript use the same scroll policy with independent follow state. Scrolling up pauses the region until the reader returns to its end. Historical entries fit shorter text within the same limit. The reasoning row opens by default and can be folded independently. New text preserves the reader’s choice. Scrollbars stay hidden while scrolling remains available.
- Disclosure changes, history loads and session restoration are not appends. Math, Mermaid and delivered assets use a separate whole-block entrance. Text never fades at both parent and child levels.
- History reconciliation observes committed reply records independently of turn state. While history lags, the client retains the observed content and refreshes history in the background. A mismatch does not create a user-facing failure or require a manual retry.

---

## 6. UI 渲染性能（可度量口径与验证）

### 6.1 延迟口径：选①，并把③作为调度规则

原稿把“帧回调进入 → DOM + 该帧绘制”定成 p95 ≤16.7ms，同时又无条件等 rAF，两者矛盾。**正式口径选①：追加延迟从一次提交（rAF 回调或空闲同任务提交）开始，到新文本写入 DOM 且该次绘制完成，p95 ≤16.7ms；其中单帧脚本 ≤4ms（长回复或含代码块 ≤8ms）。** 同时采纳③的调度：队列空闲且当前显示帧未提交过时，同任务内提交（用微任务合并同一任务到达的多帧，在下一次绘制前提交）；只有在帧到达快于显示刷新时才合并到下一次 rAF。排队等待单列为二级指标：帧到达到提交开始 p95 ≤16.7ms（最多一个刷新周期）。不选②（不把目标放宽到 33.3ms）；纯选③不能在合帧场景给出端到端 16.7ms 的诚实保证，所以只用它做调度优化。

### 6.2 突发（同一任务注入 50 帧）：工作量上限与余量结转

- 入队：50 帧同步进入 FIFO 队列，不逐帧解析/投影；微任务合并为**一次提交**，所有字符在该次提交全部写入文本节点（字符不过夜、不丢）；不按字符拆批导致延迟超上限。
- 上限与结转：上限施加在**昂贵工作**而非字符：① markdown 活跃块解析切片；② 语法高亮切片；③ 已定稿消息/turn 结算切片；④ 历史页补齐。单次提交的昂贵工作有固定时间预算（见 6.4 表），超时即停止；当前帧先把新文本以定稿纯文本显示（若块在窗口内也允许按模型渲染已完成部分），未完成的解析/高亮/结算进入结转队列，下一次 rAF 继续切片。结转只延后“结构/高亮升级”，不延后字符出现，因此不丢字符、不超延迟上限；切片失败/超时继续降级为纯文本而非长任务。
- 结算与高亮分片路径同样受 4ms/8ms 单帧脚本预算约束：结算每次只处理一个消息块/一个高亮行区间，预算耗尽即让出帧；已结算轮在完成前保持 live 模型可见（同一组件，无闪动），不会阻塞流式追加。
- 验证：单元测试用假时钟/假 rAF 注入 50 帧，断言提交次数、无丢字符、昂贵工作切片次数与预算；Playwright 用 `PerformanceObserver('longtask')` 断言流式期间 0 条 >50ms 长任务，用 mark 断言每提交脚本 p95 与延迟 p95；React Profiler（仅测试注入）断言每帧只有活跃块渲染。

### 6.3 谁渲染、谁不渲染

| 对象 | 每帧是否渲染 | 说明 |
|---|---|---|
| `ReplyTranscript` 外壳/滚动容器/Composer | 否 | 只在列表结构、状态、滚动变化时更新 |
| 其它 turn 行、已结算块、选中/历史消息 | 否 | 不可变模型 + memo；块级 `useSyncExternalStore` selector 返回对象引用不变即不渲染 |
| 当前 `ReplyTurnRow` | 仅结构变化（新块/状态） | 不订阅文本内容 |
| 过程摘要（thinking/tool） | 仅当前过程块变化 | 回答追加不触发过程区渲染 |
| 当前输出的 answer 块 | 是（唯一每帧渲染块） | `MarkdownDocument` 仅更新活跃块模型与新增 run |
| 历史静态轮次 | 加载时一次 | 无动画、无调度；折叠内容首次展开才挂载 |
| 其它会话 | 否 | 会话级 store 切片 + sessionId 选择 |

### 6.4 每帧预算分配表（预算目标，未实测）

| 工作 | 常规预算 | 长回复/代码块预算 |
|---|---:|---:|
| 帧入队/合并/状态更新 | ≤0.5ms | ≤0.5ms |
| 活跃块模型更新 + DOM 提交（含 reveal 标记） | ≤1.5ms | ≤2.5ms |
| markdown 活跃块解析（块边界窗口内） | ≤1.0ms | ≤2.5ms |
| 高亮/结算/历史切片（结转工作） | ≤0.8ms | ≤2.0ms |
| 其它（布局触发前整理、事件） | ≤0.2ms | ≤0.5ms |
| **单帧脚本合计** | **≤4ms** | **≤8ms** |

样式/布局/绘制计入 16.7ms 帧预算（脚本 4ms 留 12.7ms 给渲染管线；8ms 场景是允许超常规但只在长块/代码块且仍要求 p95 通过）。

### 6.5 不达标时的降级阶梯（按顺序）

1. 解析/高亮切片超预算：新字符仍当帧全部以纯文本定稿显示，结构/高亮转入下一帧切片升级；不丢字、不延长字符延迟。
2. 单个块超过窗口上限：整块当帧按纯文本渲染，标记 dirty，后续空闲按切片补解析；冻结前缀不变量不被破坏。
3. 突发 50 帧：合并一次提交，跳过揭示动画（全部定稿），昂贵工作只跑预算内切片。
4. 代码高亮持续超预算：先显示未高亮代码，按行/区间分批升级；不整块重高亮。
5. reduced-motion / 触发中断 / 完成：立即定格，不播动画。
6. 折叠内容：未展开不解析不挂载，消除不可见成本。

### 6.6 有界窗口冻结规则（重要 2）

- 窗口从**上一个块边界**起算：`frozenPrefix` 是已冻结的块完整 markdown 源前缀；`tail` 从该边界到最新源末尾；每次解析只处理 `tail`（最多再冻结确认闭合的顶层块）。
- 只在**块边界（空行分隔或块闭合：围栏闭合行、列表/引用/表格确认结束、数学块闭合等）**冻结，绝不在词/行/块内部冻结。冻结后不重解析。
- 不变量：**`frozenPrefix` 必然是零个或多个完整顶层块的拼接**（可由 `parse(frozenPrefix)` 完整得到同样的块模型；随机切分性质测试断言冻结边界永不落在块内部）。
- 单个块超窗（例如超长代码围栏/大型表格）：不切块内部；该块当帧整块按纯文本显示并进入 dirty 队列，块闭合或空闲预算可用时再按切片解析成结构；解析完成且确认边界后才冻结。
- 补充保护：冻结块中若含未解析的引用式链接标签，后续新块若引入同名 link reference definition，则只把受影响的冻结块解冻回窗口重解析（保证语义正确，不破坏块完整不变量）。

---

## 7. 代码复杂度（重要 1：结论以 S1 实测为准）

### 7.1 旧实现实测基线

- 删除清单：21 文件 / **7,185 行**（实测）。
- 随迁辅助：`webui-mermaid.tsx` 355 行 + `message-file-reference.ts` 36 行 = 391 行；旧回复流相关合计 **7,576 行 / 23 文件**。
- 旧状态/上下文/入口：`WebuiStreamState` 一包 16 项字段（含 messages/workspaceProgress 等混杂）；4 个 markdown 流式 context（`markdown.public.tsx:742-744`）；组件实例内 block cache + refs + rAF + setTimeout（`markdown.public.tsx:679-741,780-825`）；渲染入口分散在 6 个 UI 文件（markdown public、SessionTranscript、MessageItem、AssistantBody、TranscriptPrimitives、ActivityIndicator）及多个导出组件。

### 7.2 新架构模块与职责边界（预计，估算不作结论）

| 业务 | 预计模块数（估算） | 职责边界 |
|---|---:|---|
| `features/markdown` | 约 13–15 文件（contracts 2，projection 5–6，ui 6–7） | 只做 markdown 解析/规则/单一块渲染/窗口/mermaid/文件引用；不持有会话状态、不写 store、不做流调度 |
| `features/reply-stream` | 约 16–18 文件（contracts 4，projection 5–6，application 3，bindings 1–2，ui 4–5） | 只做回复内容模型、增量折叠、结算、块级订阅与回复 UI；不重写 markdown 块 DOM |
| `features/turn` 新替换模块 | 5 文件（contracts 1，projection 2，application 2） | 只做 turn 控制面状态与流接入；不持有回复正文模型 |
| 修改的既有文件 | 约 20 个（矩阵中 33 个引用方中涉及装配/选择器/绑定等） | 类型与接线改写，语义保留 |

**复杂度结论改口径**：删除文件数 21（+2 迁出）是实测；新模块文件数预计约 34–38、总行数无法在设计阶段可靠估算（上一版 4,600 偏低，因为未足额计入静态 markdown 产品规则、mermaid 355 行、窗口/切片/动画与三外部业务）。因此**不再写“复杂度下降”作为已证结论**；S1 完成后以 `wc -l` 实测填入本节并复审：核心 `features/markdown + features/reply-stream + turn 新替换模块` 的实测行数若 ≥ 被删除的 7,576 行，或状态/上下文/渲染入口数量未按本节下降，则暂停后续步骤并回到设计复审。当前可确定的下降项：上下文 4 → 1（仅保留 markdown 工作区文件 URL provider 上下文，属展示设施非旧流机制）；块缓存/旧 reveal 状态归零；回答渲染入口 1 个；旧流控制与回复内容从 1 个大状态拆为 2 个单职责状态（字段更窄）。

### 7.3 markdown 产品规则对等清单（逐条旧实现 → 新承接位置）

| # | 产品规则 | 旧实现证据 | 新承接位置 |
|---|---|---|---|
| 1 | 15 种代码语言高亮 + `toml→ini` 别名、`ignoreIllegals`、异常/空结果回退纯代码、共享 hljs core 注册 | `markdown.public.tsx:40-56,82-103` | `markdown/projection/code-fence.ts` + `ui/MarkdownCodeBlock.tsx` |
| 2 | 代码行号 gutter：空正文/单行无换行不显示行号 | `markdown.public.tsx:105-112,562-572` | `code-fence.ts` + `MarkdownCodeBlock.tsx`（保留 `webui-code-gutter` 类） |
| 3 | 行内/块级 KaTeX：`$`/`$$`、`\(` 起点、单 `$` 不跨行且不接数字、含 CJK 不当公式、```math 围栏、渲染失败回退 code/pre | `markdown.public.tsx:121-159,418-431,537-551` | `projection/math.ts` + `MarkdownInlineView` / `MarkdownBlockView` |
| 4 | Mermaid 围栏 `mermaid`/`mmd`、尾随属性剥离、动态 import、10s 超时、SVG 清洗、主题跟随、失败回退纯围栏 | `markdown.public.tsx:552-559`；`webui-mermaid.tsx:1-355` | `ui/MermaidDiagram.public.tsx` + code block 分支 |
| 5 | 文件引用：`[名]\n(路径) — 说明` 归一化、`[name](绝对路径)` 扩展、行号/范围解析、路径越界/控制字符校验、工作区外绝对路径保留 | `markdown.public.tsx:160-176,305-308`；`message-file-reference.ts:1-36` | `contracts/file-reference.ts` + `projection/inline-rules.ts` |
| 6 | 行内代码/链接文件引用阈值：目录路径、已知扩展名、无扩展名白名单、内联媒体扩展；文件图标去重；点击 `onOpenFile` 阻止默认跳转；`data-webui-file-reference` | `markdown.public.tsx:60-81,193-198,285-288,411-416,432-447` | `inline-rules.ts` + `MarkdownInlineView.tsx` |
| 7 | 媒体：image/video/audio 扩展识别、4 次×800ms 重试、非 lazy、`WebuiFileMedia`/`webuiInlineMediaKind` 公开接口 | `markdown.public.tsx:213-288` | `projection/media.ts` + `ui/MarkdownMedia.tsx`（导出类型/函数供兼容） |
| 8 | 链接安全白名单：`#`、http(s)/mailto、无 scheme 相对路径允许；`//` 与其它 scheme 拒绝 | `markdown.public.tsx:180-186,438` | `inline-rules.ts` + `MarkdownInlineView.tsx` |
| 9 | 链接标签不再二次词法化（防嵌套 `<a>` 即 autolink 双锚点）；裸文本二次词法化（列表/引用内补齐链接/强调/代码/数学/文件引用） | `markdown.public.tsx:440-442,462-477` | `inline-rules.ts`（显式 lexBareText 规则）+ 对应测试重写 |
| 10 | 表格：左右/居中对齐（单元格优先、回退列）、`webui-table-shell`、表头表体结构 | `markdown.public.tsx:585-625` | `projection/block-model.ts` + `ui/MarkdownTable.tsx` |
| 11 | 基础块：段落、h1-h6、引用、有序/无序嵌套列表、hr、br/space、text→p、未知回退；列表/引用递归传偏移 | `markdown.public.tsx:533-536,626-668` | `projection/block-model.ts` + `ui/MarkdownBlockView.tsx` |
| 12 | 流式可见内容保护：代码围栏外未完成的 `<deliver-assets|deliver_assets|image-gallery|media` 标签前缀隐藏到它可分类 | `markdown.public.tsx:746-768` | `markdown/projection/streaming-guard.ts`（供 reply-stream 流式调用） |
| 13 | 工作区文件 URL provider | `markdown.public.tsx:204-211` | `MarkdownDocument` 提供 provider（保留子项语义） |
| 14 | 流式恢复前缀去重/打断/完成态 | `markdown.public.tsx:742-744,770-778,859-878` | **不属于 markdown 规则**：由 reply-stream owner/模型按消息 id 与内容前缀合并，旧 context 机制删除，行为测试重写 |
| 15 | 旧揭示区间、块缓存、rAF 合帧、清理定时器 | `markdown.public.tsx:290-391,393-508,679-741,780-885` | **真删除**；由新 reveal run 模型 + owner 调度替代 |

### 7.4 mermaid 与 message-file-reference 归属（已定）

- `features/transcript/ui/webui-mermaid.tsx` 删除，改写并迁入 **`features/markdown/ui/MermaidDiagram.public.tsx`**；属于 markdown 业务，只有 markdown 使用；因 S1 过渡期旧 `markdown.public.tsx` 需要改引它，先以 `.public.tsx` 发布，删除旧实现后仍保留为 markdown 的发布能力（不新增跨业务私有导入）。
- `features/transcript/projection/message-file-reference.ts` 删除，迁入 **`features/markdown/contracts/file-reference.ts`**（纯函数与类型，无导入，符合 contracts 层）；旧 `SessionTranscript`/`MessageItem`/`AssistantBody` 在 S1/S2 改引新契约，S4 随旧实现删除；`diff-workspace-boundary.ts:14` 仅更新注释，无代码依赖。

---

## 8. 可维护性

### 8.1 新增内容块 / 流式事件的改动点

| 变更 | 固定改动点 |
|---|---|
| 新增 markdown 块（如新围栏种类） | `markdown/contracts/markdown.ts` 块联合类型 → `projection/parse-document.ts`（或子规则文件）产出 → `ui/MarkdownBlockView.tsx` 分发 → 共享样式（`client/styles/markdown.css`；若带动效同步 motion-inventory 与 css-structure 测试） |
| 新增产品块（工具卡/附件卡等） | `reply-stream/contracts/reply-model.ts` 加块类型 → `projection/message-blocks.ts` 产出 → `ui/ReplyBlockSlot.tsx` 映射到组件 → 若新 UI 文件登记 `webui-presentation-inventory.json`（含签名）/overlay 清单（若是浮层） |
| 新增流式事件/帧 | `features/turn` 的帧识别/控制面（若改变控制状态）→ `reply-stream/contracts/reply-events.ts` 事件联合 → `projection/streaming-reply.ts` 纯折叠（只替换活跃块）→ 可能需要 UI 块；wire DTO 变化另改 `shared/contracts/stream.ts` |
| 新增动画效果 | 共享样式表 keyframe + `motion-inventory.json` + `check-webui-motion.mjs` 许可（仅 feature CSS 需要例外）+ css-structure 测试；业务不写内联计时 |

### 8.2 稳定契约与易变点

- 稳定契约：`TurnStreamState` 控制面（跨业务 8 个消费者）；`ReplyTurn`/`ReplyBlock` 只读模型（UI 与测试）；`MarkdownDocument` 公开 props（3 个外部业务 + reply-stream）；`file-reference` 解析契约（路径/行号规则）；presentation/motion/overlay 三个清单契约。
- 易变点：wire frame 形状、消息 part 载荷、markdown 产品规则细节、工具展示标签/图标；全部收敛在 parser/projection/叶子表里，UI 外壳和 store 不感知。

### 8.3 测试分层

1. **纯函数/对等层**：markdown 规则逐条对等测试（用同一输入组对比旧行为规格预期，不导入旧实现）；增量窗口不变量与 link-reference 解冻；`buildReplyTurn` 历史/活流模型一致性；`streaming-reply` 不修改旧块引用；调度器假时钟/50 帧突发/预算切片；turn 控制面 reducer。
2. **组件/SSR 层**：`MarkdownDocument` 静态/活流同一 DOM 契约；回答单处挂载；历史无动画；折叠首次展开才挂载；块级订阅只重渲染活跃块；取消/中断/完成定格。
3. **浏览器行为/视觉层**：渐变动画规格（§5, including reduced motion and burst settlement）；retry/edit/rewind；跨段选区与复制；滚动跟随/用户接管/跳转高亮；会话切换不重播；性能指标（p95 延迟、脚本预算、0 长任务、长回复/代码块）；
4. **门禁层**：依赖/角色/发布边界/呈现清单/动效/浮层/路径元数据/源清单/旧符号守卫。

---

## 9. 分步提交、门禁行为与旧符号零命中（阻塞 5、阻塞 4）

### 9.1 S1/S2 构建图门禁行为：静态已查清，无“未引用即被拦”

已核对实际门禁实现（只读静态核对，未运行）：

| 门禁 | 实际行为 | 对未引用新模块的结论 |
|---|---|---|
| `check:webui-dependency`（`scripts/check-webui-dependency.mjs`） | 解析全部 TS/TSX，按源码 import 建图，查允许边、未解析导入、循环、基线漂移 | **不检查是否从 entry 可达**；新模块只要层次合法、导入可解析即通过（新增文件必须满足 view/contracts 等规则） |
| `check:webui-presentation` | 扫所有 `features/*/ui`、`shell/`、`ui/` 的 ts/tsx；每个 UI 模块必须已在 `webui-presentation-inventory.json` 分类 | 新 UI 文件必须先登记，未登记失败；与是否被入口引用无关 |
| `check:webui-motion` | 扫全部 CSS 与 TS/TSX；keyframe/时长必须在 `motion-inventory.json`；feature 业务的动画声明需白名单；禁内联 animation/WAAPI/smooth scroll | 新模块只要不写 feature motion 声明、动效放共享样式并登记即通过 |
| `check:webui-overlays` | 扫 `role="dialog"`/`WebuiDropdown` 等并与 inventory 双向比对 | 只有含浮层的模块需登记；纯内容模块无关 |
| `check:webui-boundary` | 读 esbuild metafile inputs，并 `verifyBuildIntegrity` 对 `packages/webui/src` 全部文件做哈希（`webui-build-integrity.mjs:12-35`） | **无 orphan 检查**：未被入口引用的新源文件不在 metafile inputs 里不报错；但新增/删除源文件后必须先 `pnpm build:webui` 更新产物与完整性记录，否则报 “Stale or modified WebUI build input/output / file set changed” |
| `check:source` | `release/public-source.json` 是文件清单 | 增删文件后必须 `node scripts/source-inventory.mjs --write` 并跑 `pnpm check:source` |
| `path-metadata-f00` 测试 | 当前每个源路径必须出现在 oracle 且分类一致（`:82-90`） | 新增源路径必须登记，否则失败；旧路径 case 不需删除（保留仍通过） |

因此 S1/S2 的确定方案：S1/S2 每次增删源文件后同步五项——presentation inventory、motion inventory/共享样式、`path-metadata-f00.json` 新路径 case、`node scripts/source-inventory.mjs --write`、必要时 `pnpm build:webui` 后跑 `check:webui-boundary`。不留临场应变。

### 9.2 分步提交（不允许旧渲染器临时副本）

| 提交 | 内容 | 验收 |
|---|---|---|
| **S1 新 markdown 引擎 + 产品规则对等测试** | 新增 `features/markdown` 全套 contracts/projection/ui（含 `MarkdownDocument.public`、`MermaidDiagram.public`、`file-reference` 迁移）；旧 `markdown.public.tsx` 只改引 mermaid/文件引用新位置，仍为唯一线上渲染器；新增静态/增量/窗口/规则对等测试；更新 inventory/oracle/public-source；在共享 CSS 加新 reveal keyframe 并存档（旧动画尚在，二者均登记） | 规则对等测试全过；`check:webui-dependency`、`check:webui-presentation`、`check:webui-motion`、`check:webui-overlays` 通过；`wc -l` 实测填入设计并复审复杂度 |
| **S2 历史列表切到新静态模式** | 新增 `features/reply-stream` 静态模型与 `ReplyTranscript`/`ReplyTurnRow`/块组件（历史部分），用 `MarkdownDocument` 静态渲染，无动画；三个外部业务改引 `MarkdownDocument`；`main.tsx`/shell/MessageActions/QuestionnaireResponse 类型切换；历史列表走新静态模式；旧活跃 turn 仍由旧路径渲染（旧路径不再加功能） | 历史渲染、折叠首展挂载、无动画、选中复制、跳转高亮、视觉基线不回归；旧路径仍可用 |
| **S3 活流切换** | 落地 `TurnStreamState` 新契约与 turn 控制面改写；`turn-stream-sink`/`turn-stream-bundle`/`turn-recovery`；`ReplyStreamOwner` + 调度/预算/窗口消费 + 块级订阅 + 活流 UI + 揭示动画；`reply-settlement` 替换 `transcript-settlement`；session store 增加 `reply` 切片；所有矩阵引用方完成切换。旧 21 文件此时已无运行时引用 | 流式/中断/重连/切换/突发 50 帧/性能测试通过；无旧路径调用 |
| **S4 删除旧实现并启用零命中守卫** | 删除 21 文件 + `webui-mermaid`/`message-file-reference` 旧路径；删除旧 CSS 动画段（`transcript.css:106-116`、`markdown.css:318-331`）；删/改旧测试与门禁断言、inventory 条目、路径元数据旧注释；加入守卫脚本与 verify 步骤（或归入已有 source 门禁） | 旧符号/旧路径守卫全绿；typecheck、webui 单测、门禁通过 |
| **S5 性能/视觉/文档收口** | 浏览器测试与视觉基线复跑；性能指标报告；文档 `packages/webui/docs/client/transcript-rendering.md`、`docs/architecture/ownership.md`、`layered-model.md`、module-map 说明同步；最终源清单同步 | 浏览器/性能/视觉按第 10、11 节验收；无遗留旧符号 |

任何一步都不出现“旧渲染器静态副本”；S1 只新增新引擎且旧实现仍唯一在线；S2 历史先切；S3 活流切；S4 旧实现删除；出问题按提交回退。

### 9.3 旧符号零命中守卫（阻塞 4）

分两层，均只扫 **git 跟踪文件**（`git ls-files` 取交集，天然排除 `.gitignore` 的 `dist-webui`/`dist-webui-npm` 构建产物）：

1. **路径守卫（主判据）**：21 个旧路径不存在；`packages/webui/src`、`packages/webui/test`、`scripts` 的 git 跟踪 TS/TSX/MJS 中不得再出现解析到这 21 个路径（及迁出的 `webui-mermaid.tsx`、`message-file-reference.ts`）的 import/re-export/dynamic import。允许例外仅限明确数据夹具/文档类路径白名单（如 `path-metadata-f00.json` 的冻结 corpus、文档页），逐一列在脚本内并由评审确认。
2. **唯一符号守卫（辅助判据）**：只对唯一命名、非通用的旧导出符号生效：`upsertMessage`、`blockSignature`、`WebuiStreamRevealRange`、`WEBUI_STREAM_REVEAL_WINDOW_MS`、`WebuiMarkdown`、`WebuiSessionTranscript`、`WebuiAssistantBody`、`WebuiActivityGroup`、`WebuiThinkingBlock`、`WebuiTurnProcess`、`MessageAfterQueryStreamingPlaceholder`、`WebuiStreamInterruptedContext`、`WebuiStreamResumeTextContext`、`WebuiStreamFinishContext`、`projectWebuiTranscriptView`、`projectWebuiTranscriptMessages`、`projectWebuiProcessSegments`、`projectWebuiMessage`、`createWebuiTranscriptSettlementOwner`、`buildWebuiStreamLoopSink`、`streamStateBundle`、`reduceWebuiStreamFrame`、`initialWebuiStreamState`、`WebuiStreamState`、`WebuiStreamMessage`、`isTurnLive`、`matchesWebuiTurnIdentity`、`WebuiMermaid`。排除已确认通用名：`MessageItem`、`SessionTranscript`、`AssistantBody`、`TranscriptPrimitives`、`ActivityIndicator`（这些仍有大量其它文件/测试命中；由路径守卫负责，不用作全局符号守卫）。
3. **新命名不复用通用名**：新模块统一 `Reply*`、`Markdown*`、`TurnStream*`、`MermaidDiagram`；已在当前仓库检索确认 `ReplyStreamState`、`ReplyTurn`、`ReplyTranscript`、`MarkdownDocument`、`MermaidDiagram`、`TurnStreamState`、`isTurnStreamLive`、`matchesTurnStreamIdentity` 等均为零命中，避免守卫歧义。

---

## 10. 测试与门禁契约重写范围（含门禁补漏）

### 10.1 用户点名/实测的硬编码门禁（逐项）

| 文件:行 | 内容 | 处理 |
|---|---|---|
| `packages/webui/test/gates/fixtures/path-metadata-f00.json:3431-4034` | 21 条旧路径在冻结 oracle 中；`:82-90` 要求当前所有源路径都登记 | 为全部新增源路径补 case（按 README：stripping only `.public`；不得从当前分类器重生成期望）；旧 case 可保留；若清理按 README 单独评审 |
| `packages/webui/test/gates/webui-dependency-check.test.ts:234,247,254,335,462` | 分类/模糊文件断言引用旧路径（234 `stream-state.ts`、247 `message-projection.ts`、254 `SessionTranscript.tsx`、335、462） | 改写为新路径断言；`KNOWN_AMBIGUOUS_FILES` 仍空；确认 `features/reply-stream/projection`/`features/markdown/projection` 分类为 view |
| `packages/webui/test/unit/turn-boundary-prohibitions.test.ts:42,102,134-144,151-154` | `TURN_MODULES` 含 `stream-state-bundle.ts`；声明 owner 指向 `stream-loop-sink.ts`；phase 枚举文件与 `WebuiStreamState["phase"]` | 全部改新文件/新符号：`turn-stream-bundle.ts`、`buildTurnStreamSink`、`turn/contracts/turn-stream.ts`、`TurnStreamState["phase"]` |
| `packages/webui/test/unit/webui-ownership-acceptance.test.ts:70` | 发布清单含 `features/transcript/ui/markdown.public.tsx` | 替换为 `features/markdown/ui/MarkdownDocument.public.tsx`、`features/reply-stream/ui/ReplyTranscript.public.tsx`、`features/markdown/ui/MermaidDiagram.public.tsx`、`features/reply-stream/application/reply-settlement.public.ts` 等新发布面；`:63` stream-state.public 保留 |
| `packages/webui/test/unit/event-kinds.test.ts:126,127` | 读取 `message-projection.ts`/`transcript-projection.ts` | 改指向新的 reply 投影文件；保持「只有注册表和 reducer 命名 runtime event kind」的契约 |
| `packages/webui/test/unit/goal-interaction-prohibitions.test.ts:149` | 排除 `message-parts.ts` 的 message-block kinds | 改为新 `features/reply-stream/projection/message-blocks.ts`（否则新文件会被判违规） |
| `packages/webui/test/unit/webui-role-check.test.ts:197,306,308` | 合成 fixture 使用 `SessionTranscript.tsx` 路径 | 改为 `ReplyTranscript.public.tsx` 等新公开 UI 路径，保持规则覆盖 |
| `packages/webui/test/unit/transcript-file-anchor-anchors.test.tsx:59` | 读 `markdown.public.tsx` 源码验证点击接线 | 改读新 `MarkdownInlineView.tsx`（或包含点击接线的实际文件）；导入改 `MarkdownDocument` 与 `file-reference` 新路径 |
| `scripts/lib/webui-overlay-inventory.json:198` | `MessageItem.tsx` 条目 | 删除该条目；新增新浮层（若有）登记；`MessageActions.tsx` 条目（194 行）保留 |
| `scripts/lib/webui-dependency-rules.mjs:191,194` | 注释引用 `turn/projection/stream-state.ts` | 更新注释到新契约路径（规则表本身不变；`PROJECTION_DOMAIN` 不加入新投影基名） |
| `packages/webui/docs/design/motion-inventory.json:18` | lottie `streaming-rose-loader.json` owner 为 `ActivityIndicator.tsx` | owner 改为 `features/reply-stream/ui/ReplyActivityIndicator.tsx`（renderer 仍 `ui/feedback.tsx:WebuiLottie`） |
| 同文件 `:36-45` | `transcript.css` 的 `message-appear`/0.18s 与 `:118-135` 跳转高亮 | 删 message-appear 与 0.18s 条目；保留 1.2s/`webui-turn-jump-flash` |
| 同文件 `:67-71` | `styles/markdown.css` 的 `webui-markdown-stream-reveal` | 替换为新 keyframe 条目（distinct，注明流式淡入）；duration 用 surface token 时按清单规则登记 |
| `scripts/check-webui-motion.mjs:24-31` | 例外表含 `message-appear` | 移除 `message-appear`；新动画放共享样式表避免新增 feature 例外 |
| `packages/webui/test/unit/webui-w0-css-structure.test.ts:889-928,974-1020` | reduced-motion 与 keyframe 精确清单 | 同步新 keyframe 与 reduced-motion 规则，移除 `.message-animate-in`/`message-appear`/`webui-markdown-stream-reveal` |
| `scripts/lib/webui-presentation-inventory.json:115-130,309-324` | 6 个删除 UI 的条目与签名 | 删除 `ActivityIndicator`、`AssistantBody`、`MessageItem`、`SessionTranscript`、`TranscriptPrimitives`、`markdown.public` 条目；为所有新 UI 文件补分类与签名（`--accept-review` 仅用于确认已评审的新签名） |
| `release/public-source.json` | 文件清单 | 每个提交增删文件后 `node scripts/source-inventory.mjs --write` 并 `pnpm check:source` |
| `test/vitest-suites.json` | 测试文件清单 | 新增/改名测试登记到正确分组（如 markdown 对等测试、reply-stream 单测）；删除旧条目 |

### 10.2 单测重写清单（38 个直接导入旧模块的文件）

按类别列出（全部需改导入/契约，部分整体重写）：

- **markdown 组**：`markdown-autolink-double-anchor.test.tsx`、`markdown-codeblock-c1-highlight.test.tsx`、`markdown-codeblock-c2-line-numbers.test.tsx`、`markdown-mermaid.test.tsx`、`transcript-fences.test.ts`、`transcript-file-anchor-anchors.test.tsx`、`workspace-panel-state.test.ts`（import `WebuiMarkdown`）——改写为 `MarkdownDocument` 新入口 + 产品规则对等测试。
- **transcript 组件/模型组**：`activity-indicator.test.tsx`、`ptc-surface-regressions.test.tsx`、`runtime-warning-rendering.test.tsx`、`transcript-retry-affordance.test.tsx`、`transcript-skeletons.test.tsx`、`webui-round3-acceptance.test.tsx`、`turn-navigator.test.tsx`、`webui-shell.test.ts`、`webui-w0-ssr-fixtures.test.tsx`、`message-parts.test.ts`、`ptc-parts.test.ts`、`transcript-settled-turn.test.ts`、`transcript-shape.test.ts`、`webui-w0-projections.test.ts`、`conversation-usage-notice.test.ts`——改写为新模型/新组件；保留断言意图，不保留旧实现内部契约。
- **turn 控制/状态组**：`composer-intent.test.ts`、`connection-status.test.tsx`、`session-stream-retry.test.ts`、`stream-lease.test.ts`、`transcript-interrupt-frames.test.ts`、`transcript-retry-resend-wiring.test.tsx`、`turn-command-views.test.ts`、`turn-substrate-fences.test.ts`、`webui-application-bindings.test.tsx`、`webui-application-commands.test.ts`、`webui-event-corpus.test.ts`、`webui-role-check.test.ts`、`webui-session-purge.test.ts`、`webui-stream.test.ts`、`webui-w0-store-sequence.test.ts`、`webui-w2-effect-reducer.test.ts`——换新契约路径/符号；语义保留。
- 另有 `webui-ownership-acceptance`、`webui-role-check`、门禁测试等见 10.1。

### 10.3 浏览器与视觉测试

- `packages/webui/test/browser/transcript.spec.mjs` checks §5 with visible glyphs, progressive appends, interruption, session restoration, syntax highlighting and delivered files.
- `packages/webui/test/browser/streaming-performance.spec.mjs:35-46,70-72,149-269,380-419`：改为新指标（提交开始→DOM+绘制 p95 ≤16.7ms、脚本 ≤4ms/长回复与代码块 ≤8ms、流式 0 长任务、仅活跃块渲染、50 帧突发不丢字）；结算/高亮切片纳入预算断言。
- `packages/webui/test/browser/visual-baselines.spec.mjs:59-107` 与 `transcript-and-composer-{linux,darwin,win32}.png`：静态历史视觉应无差异；仅在确认有意视觉变更后三平台一并重生成并评审。

---

## 11. 视觉基线与回归项

| 回归项 | 验收点 |
|---|---|
| 静态视觉 | 历史/已结算消息的排版、过程摘要与回答位置、颜色、字号、代码/表格/数学/媒体与旧基线一致；`transcript-and-composer-{linux,darwin,win32}.png` 无差异（除非用户批准有意改版） |
| retry / edit / rewind | `MessageActions` 保留：重试重发、编辑回退截断、rewind 预览对话框（overlay 仍登记）；动作只在非 live 时可用（`create-application.ts:799` 的 `isTurnStreamLive` 判断继续成立） |
| 跨段选区与复制 | 揭示 run 的 `<span>` 不设 `user-select: none`；选区可跨行内/块/过程与回答；复制得到完整文本（无零宽/分裂字符）；一键复制与旧行为一致 |
| 滚动 | 流式跟随到底、用户上滚后不抢滚动、恢复跟随、TurnNavigator 跳转高亮保留且跳转不重播揭示动画 |
| 过程中断/重连/完成 | 中断立即定稿无动画；恢复不重复前缀；完成时无 DOM 重建闪动、无动画重播 |
| 折叠内容 | thinking/工具详情默认折叠不挂载；首次展开挂载且不播流式动画 |
| 性能与动效 | 第 5、6 节全部可观测指标；reduced-motion 下无动画 |

---

## 12. 待用户拍板问题（每条带推荐）

| # | 问题 | 推荐 | 备选 |
|---|---|---|---|
| Q1 | 新业务边界与命名：拆 `features/markdown`（内容引擎+单块渲染+外部三业务共用）与 `features/reply-stream`（回复内容/结算/UI）；turn 新契约为 `TurnStreamState` | **A：按上述双业务+新契约命名**（职责最清晰，守卫可做旧名零命中） | B：全部塞进 `features/reply-stream`（markdown 被三外部业务共用，容易再长成旧 `markdown.public`）；C：保留部分旧名（破坏零命中验收） |
| Q2 | Reveal coverage | Continuous reveal and blue-violet glow for appended text as specified in §5 | Whole-block animation for structured content only |
| Q3 | 高亮与结构升级时机 | **A：当帧先显示定稿文本/未高亮代码，空闲分片升级结构/高亮（满足延迟与 0 长任务）** | B：等高亮/解析完成再一起显示（延迟变大，违背 p95 目标） |
| Q4 | 已结算轮 DOM 策略 | **A：同一 `ReplyTurn` 模型与同一组件原地结算，不做历史投影重挂载；历史只补缺页，显式替换事件才更新** | B：结算时用历史模型替换内容但保持同一组件（需额外模型一致性测试，且更易出现结构变化闪动） |
| Q5 | 静态视觉基线处置 | **A：静态外观保持像素级一致，不改设计语言；3 平台基线不应有 diff** | B：借这次重建调整过程/回答间距或动画观感（需先看新截图评审，再重生成基线） |
| Q6 | mermaid 归属 | **A：迁入 `features/markdown/ui/MermaidDiagram.public.tsx`，旧文件删除** | B：留在 transcript 业务并把 markdown 反向依赖它（或复制一份，都会违反单一实现/复用规则） |

---

## 13. 未验项与只读核验记录

**本轮已静态核对**：21 文件行数 7,185、迁移引用边与导入符号（脚本扫描 `packages/webui/src` 与 `test`，38 个测试文件导入旧模块）、`stream-state.public.ts` 引用面、mermaid 355 行与文件引用 36 行、门禁脚本规则（dependency/presentation/motion/overlays/boundary/verify）、motion/presentation/overlay inventory 相关行、冻结路径夹具测试逻辑、依赖基线为空、工作树干净且分支 `main`。

**未验（不在本轮做，也不得在复审时当作已通过）**：

1. 未运行任何门禁或测试（用户要求只读且不重复跑门禁）；9.1 的门禁行为来自源码静态阅读，S1 实施时须实际执行验证。
2. 未做任何性能实测：现状卡顿占比、p95 延迟、单帧脚本预算、长任务、每帧渲染块数均为待测目标/估算。
3. 未运行浏览器测试与视觉基线，未做动画肉眼/截图验证。
4. 新架构模块数与行数为估算；复杂度结论明确推迟到 S1 实测，若实测不低于删除规模则暂停复审。
5. `webui-mermaid.tsx` 实测 355 行与用户提到的 356 行差 1 行，以当前代码 355 为准；若用户手头版本不同请指出。
6. 旧设计任务 `mvs_88978c55439b4cadb016ab7bf8f2b53d` 正文未读取，本稿不沿用其结论。
7. Desktop 未运行；上一轮按 `minimax-desktop` 技能只读检索过打包 chunk（`streamRevealMode` 等标识），本轮未依赖该结果，不作为证据。
8. 部分门禁断言的实际失败形态按代码推断（哪些 ENOENT、哪些仅路径分类未失败）未执行测试确认；重写范围按合同失效一并覆盖。
